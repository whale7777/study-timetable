package com.whale7777.timetable;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 공부 잠금: 잠금 시간에 전화·메시지(+키보드, 시스템 화면)가 아닌 앱이 앞에 오면
 * 교시표 잠금 화면으로 돌려보낸다. 설정 앱도 막혀서 잠금 중에는 이 서비스를 끌 수 없다.
 */
public class StudyLockService extends AccessibilityService {

    // 전화·메시지·연락처·긴급 통화 (삼성 + 구글 + 기본 안드로이드)
    private static final Set<String> BASE_ALLOW = new HashSet<>(Arrays.asList(
            "com.samsung.android.dialer", "com.samsung.android.incallui", "com.samsung.android.messaging",
            "com.samsung.android.app.contacts", "com.samsung.android.contacts",
            "com.google.android.dialer", "com.google.android.apps.messaging", "com.google.android.contacts",
            "com.android.dialer", "com.android.incallui", "com.android.mms", "com.android.messaging",
            "com.android.contacts", "com.android.phone", "com.android.server.telecom",
            "com.android.emergency", "com.samsung.android.emergency", "com.google.android.apps.safetyhub",
            "com.android.systemui", "android"
    ));

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Set<String> allow = new HashSet<>();
    private long lastKick = 0;

    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            try { checkForeground(null); } catch (Exception ignored) { }
            handler.postDelayed(this, 2000);
        }
    };

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        buildAllowList();
        handler.removeCallbacks(watchdog);
        handler.post(watchdog);
    }

    private void buildAllowList() {
        Set<String> s = new HashSet<>(BASE_ALLOW);
        s.add(getPackageName());
        try {
            TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
            if (tm != null && tm.getDefaultDialerPackage() != null) s.add(tm.getDefaultDialerPackage());
        } catch (Exception ignored) { }
        try {
            String sms = Telephony.Sms.getDefaultSmsPackage(this);
            if (sms != null) s.add(sms);
        } catch (Exception ignored) { }
        // 키보드 (해제 코드 입력할 때 필요)
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                List<InputMethodInfo> list = imm.getEnabledInputMethodList();
                for (InputMethodInfo i : list) s.add(i.getPackageName());
            }
        } catch (Exception ignored) { }
        allow = s;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence pkg = event.getPackageName();
        checkForeground(pkg == null ? null : pkg.toString());
    }

    private void checkForeground(String pkg) {
        if (LockStore.lockedUntil(this) == 0) return;
        if (pkg == null) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null || root.getPackageName() == null) return;
            pkg = root.getPackageName().toString();
        }
        if (allow.contains(pkg)) return;
        kick();
    }

    private void kick() {
        long now = System.currentTimeMillis();
        if (now - lastKick < 700) return;
        lastKick = now;
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        i.putExtra("ttLock", true);
        try {
            startActivity(i);
        } catch (Exception e) {
            performGlobalAction(GLOBAL_ACTION_HOME);
        }
    }

    @Override public void onInterrupt() { }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(watchdog);
        super.onDestroy();
    }

    /** 이 접근성 서비스가 켜져 있는지 */
    static boolean isOn(Context c) {
        String want = c.getPackageName() + "/" + StudyLockService.class.getName();
        String alt = c.getPackageName() + "/." + StudyLockService.class.getSimpleName();
        String list = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (list == null) return false;
        for (String s : list.split(":")) if (s.equalsIgnoreCase(want) || s.equalsIgnoreCase(alt)) return true;
        return false;
    }
}
