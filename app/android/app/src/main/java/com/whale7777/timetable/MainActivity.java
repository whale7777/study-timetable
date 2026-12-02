package com.whale7777.timetable;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** 교시표 화면이 지금 앞에 떠 있는지 (잠금 서비스가 봄) */
    static volatile boolean visible = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StudyLockPlugin.class);
        super.onCreate(savedInstanceState);
        // 흰 화면이라 상태 표시줄 아이콘을 어둡게
        try {
            androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(true);
        } catch (Exception ignored) { }
    }

    @Override
    public void onResume() { super.onResume(); visible = true; OwnerMode.sync(this, false); }

    @Override
    public void onPause() { visible = false; super.onPause(); }
}
