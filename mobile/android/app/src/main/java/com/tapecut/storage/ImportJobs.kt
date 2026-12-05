package com.tapecut.storage

import android.os.CancellationSignal
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.CancellationException

internal class ImportJobs {
    private val runs = linkedMapOf<String, Run>()

    @Synchronized
    fun begin(id: String): Run {
        check(runs.values.all { it.finished() }) { "Finish the current import first." }
        check(id !in runs) { "That import request has already been used." }
        return Run().also {
            runs[id] = it
            if (runs.size > 24) runs.remove(runs.keys.first())
        }
    }

    @Synchronized
    fun find(id: String): Run? = runs[id]

    @Synchronized
    fun cancelActive() {
        runs.values.filterNot { it.finished() }.forEach { it.cancel(null) }
    }

    class Run {
        class Item internal constructor() {
            val token: String = UUID.randomUUID().toString()
            internal var name = "Selected media"
            internal var stage = "Queued"
            internal var progress: Double? = null
            internal var error: String? = null
            internal var cancelled = false
            internal val provider = CancellationSignal()
        }

        private val lock = Any()
        private var items = emptyList<Item>()
        private var stage = "Choosing files"
        private var cancelRemaining = false
        private var done = false

        fun install(count: Int): List<Item> = synchronized(lock) {
            items = List(count) {
                Item().also { item ->
                    if (cancelRemaining) {
                        item.cancelled = true
                        item.stage = "Cancelled"
                    }
                }
            }
            stage = "Importing"
            items
        }

        fun update(item: Item, stage: String, progress: Double? = null) = synchronized(lock) {
            if (!item.cancelled) {
                item.stage = stage
                item.progress = progress
            }
        }

        fun name(item: Item, value: String) = synchronized(lock) { item.name = value }

        fun complete(item: Item): Boolean = synchronized(lock) {
            if (item.cancelled) return@synchronized false
            item.stage = "Ready"
            item.progress = 1.0
            true
        }

        fun fail(item: Item, error: String): Boolean = synchronized(lock) {
            if (item.cancelled) {
                item.stage = "Cancelled"
                item.progress = null
                return@synchronized false
            }
            item.stage = "Failed"
            item.error = error
            item.progress = null
            true
        }

        fun check(item: Item) {
            if (synchronized(lock) { item.cancelled }) throw CancellationException("Import cancelled.")
        }

        fun cancel(token: String?) {
            val providers = synchronized(lock) {
                if (token == null) cancelRemaining = true
                items.filter { item ->
                    (token == null || item.token == token) && item.stage !in finalStages
                }.map { item ->
                    item.cancelled = true
                    item.stage = "Cancelled"
                    item.progress = null
                    item.provider
                }
            }
            providers.forEach(CancellationSignal::cancel)
        }

        fun finish() = synchronized(lock) {
            val ready = items.count { it.stage == "Ready" }
            val failed = items.count { it.stage == "Failed" }
            stage = when {
                ready == items.size && ready > 0 -> "Ready"
                ready > 0 -> "Partial"
                failed > 0 -> "Failed"
                else -> "Cancelled"
            }
            done = true
        }

        fun finished(): Boolean = synchronized(lock) { done }

        fun snapshot(): JSONObject = synchronized(lock) {
            JSONObject().put("stage", stage).put("items", JSONArray(items.map {
                JSONObject().put("name", it.name).put("token", it.token).put("stage", it.stage)
                    .putOpt("progress", it.progress).putOpt("error", it.error)
            }))
        }

        private companion object {
            val finalStages = setOf("Ready", "Failed", "Cancelled")
        }
    }
}
