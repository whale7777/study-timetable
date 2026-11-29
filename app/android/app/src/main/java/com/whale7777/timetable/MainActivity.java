package com.whale7777.timetable;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StudyLockPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // 잠금 서비스가 돌려보냈을 때 화면에 바로 잠금창을 띄우게 알림
        if (intent != null && intent.getBooleanExtra("ttLock", false) && getBridge() != null) {
            getBridge().eval("window.ttLockKick && window.ttLockKick()", null);
        }
    }

    /** 잠금 중에는 뒤로가기로 앱을 못 나가게 */
    @Override
    public void onBackPressed() {
        if (LockStore.lockedUntil(this) > 0) return;
        super.onBackPressed();
    }
}
