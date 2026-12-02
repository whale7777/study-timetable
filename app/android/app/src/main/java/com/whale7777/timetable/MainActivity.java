package com.whale7777.timetable;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Bundle;
import android.telecom.TelecomManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** 교시표 화면이 지금 앞에 떠 있는지 (잠금 서비스가 봄) */
    static volatile boolean visible = false;
    private static java.lang.ref.WeakReference<MainActivity> current = new java.lang.ref.WeakReference<>(null);

    /** 완전 봉쇄 + 기기 소유자면 화면 고정(홈·최근 앱 버튼 안 먹힘), 끝나면 바로 풂 */
    static void applyLockTask() {
        MainActivity a = current.get();
        if (a == null) return;
        a.runOnUiThread(() -> {
            try {
                ActivityManager am = (ActivityManager) a.getSystemService(Context.ACTIVITY_SERVICE);
                boolean inTask = am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
                boolean want = LockStore.total(a) && OwnerMode.isOwner(a) && visible;
                if (want && !inTask) {
                    java.util.List<String> pk = new java.util.ArrayList<>();
                    pk.add(a.getPackageName());
                    try {
                        TelecomManager tm = (TelecomManager) a.getSystemService(Context.TELECOM_SERVICE);
                        if (tm != null && tm.getDefaultDialerPackage() != null) pk.add(tm.getDefaultDialerPackage());
                    } catch (Exception ignored) { }
                    OwnerMode.dpm(a).setLockTaskPackages(OwnerMode.admin(a), pk.toArray(new String[0]));
                    if (android.os.Build.VERSION.SDK_INT >= 28)
                        OwnerMode.dpm(a).setLockTaskFeatures(OwnerMode.admin(a), android.app.admin.DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS);
                    a.startLockTask();
                } else if (!LockStore.total(a) && inTask) {
                    a.stopLockTask();
                }
            } catch (Exception ignored) { }
        });
    }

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
    public void onResume() { super.onResume(); visible = true; current = new java.lang.ref.WeakReference<>(this); OwnerMode.sync(this, false); applyLockTask(); }

    @Override
    public void onPause() { visible = false; super.onPause(); }
}
