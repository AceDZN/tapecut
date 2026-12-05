package com.tapecut

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class TapeCutPackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == TapeCutModule.NAME) TapeCutModule(reactContext) else null

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(
            TapeCutModule.NAME to ReactModuleInfo(
                TapeCutModule.NAME,
                TapeCutModule::class.java.name,
                false,
                false,
                false,
                true,
            ),
        )
    }
}
