package com.whale7777.timetable;

import android.accessibilityservice.AccessibilityService;
import android.app.NotificationManager;
import android.os.Build;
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

    static StudyLockService instance;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Set<String> allow = new HashSet<>();
    private long lastKick = 0, lastModeRun = 0, lastShade = 0;
    private boolean wasLocked = false;
    private int filterAfterOn = -1;
    ModeDriver mode;

    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            try { modeTick(); } catch (Exception ignored) { }
            try { checkForeground(null); } catch (Exception ignored) { }
            handler.postDelayed(this, 2000);
        }
    };

    /* ---------- 갤럭시 모드 ---------- */
    private boolean modeOn() { return LockStore.prefs(this).getBoolean("modeKeep", false) && !ModeDriver.modeName(this).isEmpty(); }

    private int filter() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            return nm.getCurrentInterruptionFilter();
        } catch (Exception e) { return -1; }
    }

    /** 잠금 시작 → 모드 켜기, 잠금 끝 → (옵션) 모드 끄기, 잠금 중 모드가 꺼지면 다시 켜기 */
    private void modeTick() {
        boolean locked = LockStore.lockedUntil(this) > 0;
        long now = System.currentTimeMillis();
        if (locked && !wasLocked) {
            wasLocked = true;
            if (modeOn()) { lastModeRun = now; filterAfterOn = -1; mode.run(true); handler.postDelayed(() -> filterAfterOn = filter(), 20000); }
            return;
        }
        if (!locked && wasLocked) {
            wasLocked = false;
            if (modeOn() && LockStore.prefs(this).getBoolean("modeOffAfter", true)) mode.run(false);
            return;
        }
        // 잠금 중: 방해 금지가 들어가는 모드였는데 풀렸으면 다시 켬 (2분에 한 번까지)
        if (locked && modeOn() && !mode.isRunning() && filterAfterOn > NotificationManager.INTERRUPTION_FILTER_ALL
                && filter() == NotificationManager.INTERRUPTION_FILTER_ALL && now - lastModeRun > 120000) {
            ModeDriver.log(this, "모드가 꺼진 것 같아서 다시 켬");
            lastModeRun = now; mode.run(true);
        }
    }

    /** 설정 화면의 '지금 켜보기/꺼보기' */
    void testMode(boolean on) { mode.run(on); }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        mode = new ModeDriver(this);
        wasLocked = false;   // 잠금 중에 서비스가 다시 켜지면 모드도 다시 켬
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
        if (pkg != null && "com.android.systemui".contentEquals(pkg)) { maybeCloseShade(); return; }
        checkForeground(pkg == null ? null : pkg.toString());
    }

    /** 잠금 중 알림창·빠른 설정을 내리면 바로 닫음 (빠른 설정에서 모드/방해 금지를 못 끄게) */
    private void maybeCloseShade() {
        if (LockStore.lockedUntil(this) == 0 || !LockStore.prefs(this).getBoolean("blockShade", true)) return;
        if (mode != null && mode.isRunning()) return;
        handler.postDelayed(() -> {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null || root.getPackageName() == null || !"com.android.systemui".contentEquals(root.getPackageName())) return;
            if (!looksLikeShade(root)) return;
            long now = System.currentTimeMillis();
            if (now - lastShade < 400) return;
            lastShade = now;
            if (Build.VERSION.SDK_INT >= 31) performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE);
            else performGlobalAction(GLOBAL_ACTION_BACK);
        }, 150);
    }

    private static boolean looksLikeShade(AccessibilityNodeInfo root) {
        java.util.ArrayList<AccessibilityNodeInfo> q = new java.util.ArrayList<>();
        q.add(root);
        for (int i = 0; i < q.size() && i < 250; i++) {
            AccessibilityNodeInfo n = q.get(i);
            if (n == null) continue;
            String id = n.getViewIdResourceName();
            if (id != null && (id.contains("quick_settings") || id.contains("qs_") || id.contains("notification_panel")
                    || id.contains("notification_stack") || id.contains("shade"))) return true;
            for (int c = 0; c < n.getChildCount(); c++) q.add(n.getChild(c));
        }
        return false;
    }

    private void checkForeground(String pkg) {
        if (LockStore.lockedUntil(this) == 0) return;
        if (pkg == null) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null || root.getPackageName() == null) return;
            pkg = root.getPackageName().toString();
        }
        if (allow.contains(pkg)) return;
        // 모드를 켜는 중에는 모드 및 루틴 / 설정 화면을 잠깐 허용
        if (mode != null && mode.isRunning() && (pkg.equals(ModeDriver.ROUTINES_PKG) || pkg.equals("com.android.settings"))) return;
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
        if (instance == this) instance = null;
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
