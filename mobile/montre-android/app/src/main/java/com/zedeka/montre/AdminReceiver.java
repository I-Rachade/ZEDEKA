package com.zedeka.montre;

import android.app.admin.DeviceAdminReceiver;

/** Propriétaire de la montre (adb shell dpm set-device-owner …) : permet le vrai mode kiosque (Kiosk.java). */
public class AdminReceiver extends DeviceAdminReceiver {}
