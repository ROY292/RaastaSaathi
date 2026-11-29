package com.raastasaathi.partner;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.raastasaathi.partner.tracking.LocationTrackerPlugin;
import com.raastasaathi.partner.voice.NativeVoicePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocationTrackerPlugin.class);
        registerPlugin(NativeVoicePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
