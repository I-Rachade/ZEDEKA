package com.zedeka.restaurant;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RingerPlugin.class);
        registerPlugin(PrinterPlugin.class);
        registerPlugin(ServeurLocalPlugin.class);
        super.onCreate(savedInstanceState);
        // Pont Capacitor (modules natifs) aussi sur les pages du site en ligne et du serveur local.
        CloudBridge.install(getBridge());
        // Serveur local en https (certificat propre au serveur, vérifié par son empreinte) : micro des appels et du talkie.
        if (getBridge() != null) getBridge().setWebViewClient(new BoxWebViewClient(getBridge()));
        openFromNotification(getIntent());
        // Serveur local sur cet appareil : relancé à chaque ouverture de l'appli s'il est activé (au cas où Android
        // l'aurait arrêté).
        try {
            if (ServeurLocalService.actif(this) && ServeurLocalService.installe(this)) ServeurLocalService.demarrer(this);
        } catch (Exception e) {
            android.util.Log.w(ServeurLocalService.TAG, "Serveur local non relancé", e);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openFromNotification(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        // L'application est à l'écran : la page affiche l'appel et sonne elle-même.
        CallRinger.foreground = true;
        CallRinger.stopAll(this);
    }

    @Override
    public void onPause() {
        super.onPause();
        CallRinger.foreground = false;
    }

    // Notification d'appel touchée : ouvre l'écran qui répond (adresse du même site seulement).
    private void openFromNotification(Intent intent) {
        if (intent == null || getBridge() == null) return;
        String path = intent.getStringExtra(CallRinger.EXTRA_URL);
        intent.removeExtra(CallRinger.EXTRA_URL);
        if (path == null || !path.startsWith("/") || path.startsWith("//")) return;
        // Pas d'adresse de serveur dans cette appli (page de départ locale) : celle de la page ouverte, sinon le site.
        String base = getBridge().getWebView().getUrl();
        if (base == null || base.startsWith("https://localhost")) base = "https://zedeka.poinderecharge.com";
        Uri server = Uri.parse(base);
        if (server.getScheme() == null || server.getAuthority() == null) return;
        getBridge().getWebView().loadUrl(server.getScheme() + "://" + server.getAuthority() + path);
    }
}
