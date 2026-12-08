package org.nodradio.player;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle state) {
        registerPlugin(NodRadioOnlinePlugin.class);
        super.onCreate(state);
    }

    @Override
    public void onStop() {
        if (getBridge() != null) {
            getBridge().getWebView().evaluateJavascript(
                "window.dispatchEvent(new Event('nodradio-app-stopped'))",
                null
            );
        }
        super.onStop();
    }
}
