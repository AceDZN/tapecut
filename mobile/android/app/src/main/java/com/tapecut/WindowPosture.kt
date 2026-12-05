package com.tapecut

import android.app.Activity
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.facebook.react.bridge.ReactApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Separating fold bounds in window-local dp, independent of the physical display dimensions. */
internal class WindowPosture(private val context: ReactApplicationContext) {
    @Volatile private var current = JSONObject().put("hinge", JSONObject.NULL)
    private var observer: Job? = null

    fun read(): JSONObject = current

    fun resume(activity: Activity?) {
        pause()
        if (activity == null) return
        observer = CoroutineScope(Dispatchers.Main.immediate).launch {
            WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { layout ->
                val fold = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull {
                    it.isSeparating || it.occlusionType == FoldingFeature.OcclusionType.FULL
                }
                val hinge = fold?.let {
                    val density = activity.resources.displayMetrics.density.toDouble()
                    val rect = it.bounds
                    JSONObject().put("left", rect.left / density).put("top", rect.top / density)
                        .put("right", rect.right / density).put("bottom", rect.bottom / density)
                        .put("orientation", if (it.orientation == FoldingFeature.Orientation.VERTICAL) "vertical" else "horizontal")
                        .put("separating", it.isSeparating)
                }
                val next = JSONObject().put("hinge", hinge ?: JSONObject.NULL)
                if (current.toString() != next.toString()) {
                    current = next
                    if (context.hasActiveReactInstance()) context.emitDeviceEvent("TapeCutWindowLayoutChanged")
                }
            }
        }
    }

    fun pause() {
        observer?.cancel()
        observer = null
    }
}
