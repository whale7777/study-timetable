package com.whale7777.timetable;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;

/** 기기 소유자(Device Owner) 연결고리. ADB로 이 앱을 기기 소유자로 지정해야 아이콘 회색 잠금이 된다. */
public class AdminReceiver extends DeviceAdminReceiver {
    @Override
    public void onEnabled(Context c, Intent intent) { OwnerMode.sync(c, true); }
}
