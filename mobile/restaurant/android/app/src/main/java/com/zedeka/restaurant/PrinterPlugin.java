package com.zedeka.restaurant;

import android.Manifest;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Imprimantes de tickets (ESC/POS) depuis le site : le site prépare le ticket (octets), l'application l'envoie.
// Trois liaisons : réseau (Wi-Fi ou Ethernet, port 9100 « RAW »), Bluetooth (imprimante appairée, profil série SPP)
// et USB (câble OTG, imprimante branchée au téléphone ou à la tablette). Voir frontend/src/lib/printing/.
// Même fichier dans les applications restaurant, marchand et borne (seul le nom du paquet change).
@CapacitorPlugin(
    name = "ZedekaPrinter",
    permissions = { @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT }) }
)
public class PrinterPlugin extends Plugin {

    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final String USB_PERMISSION = "com.zedeka.restaurant.USB_PERMISSION";
    private static final int MAX_BYTES = 256 * 1024;
    private static final int TIMEOUT_MS = 6000;
    // Un envoi à la fois : deux tickets en même temps sur la même imprimante se mélangeraient.
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("version", 1);
        r.put("bluetooth", bluetooth() != null);
        r.put("usb", getContext().getPackageManager().hasSystemFeature("android.hardware.usb.host"));
        call.resolve(r);
    }

    // ---------- Bluetooth ----------

    private BluetoothAdapter bluetooth() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    private boolean needsBluetoothPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED;
    }

    @PluginMethod
    public void listBluetooth(PluginCall call) {
        if (needsBluetoothPermission()) {
            requestPermissionForAlias("bluetooth", call, "listAfterPermission");
            return;
        }
        listPaired(call);
    }

    @PermissionCallback
    private void listAfterPermission(PluginCall call) {
        if (needsBluetoothPermission()) {
            call.reject("Autorisez « Appareils à proximité » pour voir les imprimantes Bluetooth.", "PERMISSION");
            return;
        }
        listPaired(call);
    }

    @SuppressWarnings("MissingPermission")
    private void listPaired(PluginCall call) {
        BluetoothAdapter adapter = bluetooth();
        if (adapter == null) {
            call.reject("Cet appareil n'a pas de Bluetooth.", "NO_BLUETOOTH");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Allumez le Bluetooth du téléphone.", "BLUETOOTH_OFF");
            return;
        }
        JSArray list = new JSArray();
        for (BluetoothDevice d : adapter.getBondedDevices()) {
            JSObject o = new JSObject();
            o.put("name", d.getName() == null ? d.getAddress() : d.getName());
            o.put("address", d.getAddress());
            list.put(o);
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    // ---------- USB ----------

    @PluginMethod
    public void listUsb(PluginCall call) {
        UsbManager usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        JSArray list = new JSArray();
        if (usb != null) {
            for (UsbDevice d : usb.getDeviceList().values()) {
                if (outEndpoint(d) == null) continue;
                JSObject o = new JSObject();
                String name = Build.VERSION.SDK_INT >= 21 && d.getProductName() != null ? d.getProductName() : "USB " + d.getVendorId() + ":" + d.getProductId();
                o.put("name", name);
                o.put("address", d.getVendorId() + ":" + d.getProductId());
                list.put(o);
            }
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    // Interface « imprimante » (classe 7) de préférence, sinon la première avec une sortie en bloc.
    private static Object[] outEndpoint(UsbDevice d) {
        Object[] fallback = null;
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface itf = d.getInterface(i);
            for (int e = 0; e < itf.getEndpointCount(); e++) {
                UsbEndpoint ep = itf.getEndpoint(e);
                if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.getDirection() == UsbConstants.USB_DIR_OUT) {
                    if (itf.getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER) return new Object[] { itf, ep };
                    if (fallback == null) fallback = new Object[] { itf, ep };
                }
            }
        }
        return fallback;
    }

    private UsbDevice findUsb(UsbManager usb, String address) {
        for (UsbDevice d : usb.getDeviceList().values()) {
            if ((d.getVendorId() + ":" + d.getProductId()).equals(address)) return d;
        }
        return null;
    }

    // ---------- Envoi ----------

    @PluginMethod
    public void print(PluginCall call) {
        String kind = call.getString("kind", "");
        String address = call.getString("address", "");
        String data = call.getString("data", "");
        final byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Ticket illisible.");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            call.reject("Ticket vide ou trop long.");
            return;
        }
        switch (kind) {
            case "network":
                final int port = call.getInt("port", 9100);
                if (!isPrivateIpv4(address) || port < 1 || port > 65535) {
                    call.reject("Adresse d'imprimante invalide : une adresse du réseau local est attendue (ex. 192.168.1.50).");
                    return;
                }
                worker.execute(() -> run(call, () -> sendNetwork(address, port, bytes)));
                break;
            case "bluetooth":
                if (!BluetoothAdapter.checkBluetoothAddress(address)) {
                    call.reject("Imprimante Bluetooth inconnue.");
                    return;
                }
                if (needsBluetoothPermission()) {
                    requestPermissionForAlias("bluetooth", call, "printAfterPermission");
                    return;
                }
                worker.execute(() -> run(call, () -> sendBluetooth(address, bytes)));
                break;
            case "usb":
                printUsb(call, address, bytes);
                break;
            default:
                call.reject("Type d'imprimante inconnu.");
        }
    }

    @PermissionCallback
    private void printAfterPermission(PluginCall call) {
        if (needsBluetoothPermission()) {
            call.reject("Autorisez « Appareils à proximité » pour imprimer en Bluetooth.", "PERMISSION");
            return;
        }
        String address = call.getString("address", "");
        byte[] bytes = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        worker.execute(() -> run(call, () -> sendBluetooth(address, bytes)));
    }

    private interface Job {
        void send() throws Exception;
    }

    private void run(PluginCall call, Job job) {
        try {
            job.send();
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Impression impossible." : e.getMessage());
        }
    }

    // Réseau local seulement (10.x, 172.16-31.x, 192.168.x) : l'application ne parle jamais à une machine d'Internet.
    static boolean isPrivateIpv4(String a) {
        String[] p = a.split("\\.");
        if (p.length != 4) return false;
        int[] n = new int[4];
        for (int i = 0; i < 4; i++) {
            try {
                n[i] = Integer.parseInt(p[i]);
            } catch (NumberFormatException e) {
                return false;
            }
            if (n[i] < 0 || n[i] > 255 || p[i].length() > 3) return false;
        }
        return n[0] == 10 || (n[0] == 172 && n[1] >= 16 && n[1] <= 31) || (n[0] == 192 && n[1] == 168);
    }

    private static void sendNetwork(String host, int port, byte[] bytes) throws Exception {
        // Les imprimantes de tickets (port 9100, « RAW ») ne parlent pas TLS ; adresse du réseau local seulement.
        // nosemgrep: java.lang.security.audit.crypto.unencrypted-socket.unencrypted-socket
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), TIMEOUT_MS);
            s.setSoTimeout(TIMEOUT_MS);
            OutputStream out = s.getOutputStream();
            out.write(bytes);
            out.flush();
        } catch (java.net.SocketTimeoutException | java.net.ConnectException e) {
            throw new Exception("L'imprimante " + host + " ne répond pas. Est-elle allumée et sur le même réseau ?");
        }
    }

    @SuppressWarnings("MissingPermission")
    private void sendBluetooth(String address, byte[] bytes) throws Exception {
        BluetoothAdapter adapter = bluetooth();
        if (adapter == null) throw new Exception("Cet appareil n'a pas de Bluetooth.");
        if (!adapter.isEnabled()) throw new Exception("Allumez le Bluetooth du téléphone.");
        BluetoothDevice device = adapter.getRemoteDevice(address);
        BluetoothSocket socket = null;
        try {
            try {
                socket = device.createRfcommSocketToServiceRecord(SPP);
                socket.connect();
            } catch (Exception first) {
                // Certaines imprimantes bon marché n'acceptent que la liaison « non sécurisée ».
                if (socket != null) closeQuietly(socket);
                socket = device.createInsecureRfcommSocketToServiceRecord(SPP);
                socket.connect();
            }
            OutputStream out = socket.getOutputStream();
            out.write(bytes);
            out.flush();
            // Laisser le temps à l'imprimante de tout recevoir avant de couper la liaison.
            Thread.sleep(Math.min(3000, 400 + bytes.length / 20));
        } catch (java.io.IOException e) {
            throw new Exception("L'imprimante Bluetooth ne répond pas. Est-elle allumée et appairée ?");
        } finally {
            if (socket != null) closeQuietly(socket);
        }
    }

    private static void closeQuietly(BluetoothSocket s) {
        try {
            s.close();
        } catch (Exception ignored) {}
    }

    private void printUsb(PluginCall call, String address, byte[] bytes) {
        UsbManager usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        UsbDevice device = usb == null ? null : findUsb(usb, address);
        if (device == null) {
            call.reject("Imprimante USB non branchée.");
            return;
        }
        if (usb.hasPermission(device)) {
            worker.execute(() -> run(call, () -> sendUsb(usb, device, bytes)));
            return;
        }
        // Première fois : Android demande « Autoriser Zedeka à accéder à l'imprimante ? ».
        Context ctx = getContext();
        int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        Intent intent = new Intent(USB_PERMISSION).setPackage(ctx.getPackageName());
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, intent, flags);
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                try {
                    c.unregisterReceiver(this);
                } catch (Exception ignored) {}
                if (usb.hasPermission(device)) worker.execute(() -> run(call, () -> sendUsb(usb, device, bytes)));
                else call.reject("Accès à l'imprimante USB refusé.", "PERMISSION");
            }
        };
        IntentFilter filter = new IntentFilter(USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else ctx.registerReceiver(receiver, filter);
        usb.requestPermission(device, pi);
    }

    private static void sendUsb(UsbManager usb, UsbDevice device, byte[] bytes) throws Exception {
        Object[] found = outEndpoint(device);
        if (found == null) throw new Exception("Cet appareil USB n'est pas une imprimante.");
        UsbInterface itf = (UsbInterface) found[0];
        UsbEndpoint ep = (UsbEndpoint) found[1];
        UsbDeviceConnection conn = usb.openDevice(device);
        if (conn == null) throw new Exception("Imprimante USB inaccessible.");
        try {
            if (!conn.claimInterface(itf, true)) throw new Exception("Imprimante USB occupée.");
            int chunk = Math.max(64, ep.getMaxPacketSize() * 64);
            for (int off = 0; off < bytes.length; off += chunk) {
                int len = Math.min(chunk, bytes.length - off);
                int sent = conn.bulkTransfer(ep, bytes, off, len, TIMEOUT_MS);
                if (sent < 0) throw new Exception("L'imprimante USB ne répond pas.");
            }
            conn.releaseInterface(itf);
        } finally {
            conn.close();
        }
    }
}
