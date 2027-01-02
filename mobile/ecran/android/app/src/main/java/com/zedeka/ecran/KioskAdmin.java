package com.zedeka.ecran;

import android.app.admin.DeviceAdminReceiver;

// Rend le verrou complet possible : une fois l'appli déclarée propriétaire de l'appareil
// (adb shell dpm set-device-owner com.zedeka.ecran/.KioskAdmin), elle s'épingle sans sortie possible.
public class KioskAdmin extends DeviceAdminReceiver {}
