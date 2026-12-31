package com.zedeka.restaurant;

import android.webkit.WebView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.Bridge;
import com.getcapacitor.Logger;

import java.lang.reflect.Method;
import java.util.Collections;

/**
 * Cette appli démarre sur sa page locale (https://localhost), puis ouvre le site en ligne ou le serveur local du
 * restaurant. Capacitor 8 n'ajoute son pont (window.Capacitor et la liste des modules natifs : imprimante, sonnerie,
 * alertes, version) qu'aux pages de l'adresse de départ. Sans lui, la page du site ne voit aucun module.
 * On ajoute donc le même script au début de chaque page, seulement dans la fenêtre principale et seulement pour le
 * site Zedeka, une adresse du réseau local ou cet appareil quand il est le serveur local (127.0.0.1). Les autres
 * adresses ne s'ouvrent pas dans l'appli.
 */
final class CloudBridge {
    private CloudBridge() {}

    static void install(Bridge bridge) {
        if (bridge == null || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        try {
            String script = capacitorScript(bridge);
            if (script == null || script.isEmpty()) return;
            String guarded =
                "(function(){var h=location.hostname;if(window.top!==window||h==='localhost'||window.Capacitor&&window.Capacitor.PluginHeaders)return;" +
                "if(!(h==='zedeka.poinderecharge.com'||/\\.local$/.test(h)||/^(10\\.|127\\.0\\.0\\.1$|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(h)))return;" +
                "window.__zedekaBridge=true;})();\n" +
                "if(window.__zedekaBridge){\n" + script + "\n}";
            WebView webView = bridge.getWebView();
            WebViewCompat.addDocumentStartJavaScript(webView, guarded, Collections.singleton("*"));
        } catch (Exception e) {
            Logger.error("CloudBridge", "Pont non ajouté aux pages du site", e);
        }
    }

    /** Le script que Capacitor ajoute à sa page de départ (Bridge.getJSInjector, privé). */
    private static String capacitorScript(Bridge bridge) throws Exception {
        Method build = Bridge.class.getDeclaredMethod("getJSInjector");
        build.setAccessible(true);
        Object injector = build.invoke(bridge);
        if (injector == null) return null;
        Method text = injector.getClass().getDeclaredMethod("getScriptString");
        text.setAccessible(true);
        return (String) text.invoke(injector);
    }
}
