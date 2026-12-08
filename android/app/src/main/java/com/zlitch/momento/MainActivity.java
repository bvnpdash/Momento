package com.zlitch.momento;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MomentoPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
