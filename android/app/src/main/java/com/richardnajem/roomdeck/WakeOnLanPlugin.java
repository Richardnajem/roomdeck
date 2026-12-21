package com.richardnajem.roomdeck;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Sends a Wake-on-LAN magic packet from the phone so the PC can be woken while the
 * RoomDeck bridge on the PC is asleep. Sends UDP ports 9 and 7 to the broadcast
 * address of every usable network interface (Wi-Fi, Ethernet, hotspot), bound to
 * that interface's own address, with the global broadcast as a fallback.
 */
@CapacitorPlugin(name = "WakeOnLan")
public class WakeOnLanPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static boolean isVpnName(String name) {
        if (name == null) return false;
        String n = name.toLowerCase();
        return n.startsWith("tun") || n.startsWith("ppp") || n.startsWith("wg")
            || n.startsWith("ipsec") || n.startsWith("tap") || n.contains("vpn");
    }

    private static byte[] macBytes(String mac) {
        String clean = mac == null ? "" : mac.trim().replace('-', ':').toUpperCase();
        if (!clean.matches("^([0-9A-F]{2}:){5}[0-9A-F]{2}$")) return null;
        String[] parts = clean.split(":");
        byte[] bytes = new byte[6];
        for (int i = 0; i < 6; i++) bytes[i] = (byte) Integer.parseInt(parts[i], 16);
        return bytes;
    }

    private static byte[] magicPacket(byte[] mac) {
        byte[] packet = new byte[6 + 16 * 6];
        for (int i = 0; i < 6; i++) packet[i] = (byte) 0xff;
        for (int r = 0; r < 16; r++) {
            for (int i = 0; i < 6; i++) packet[6 + r * 6 + i] = mac[i];
        }
        return packet;
    }

    @PluginMethod
    public void wake(PluginCall call) {
        String mac = call.getString("mac", "");
        byte[] macBytes = macBytes(mac);
        if (macBytes == null) {
            call.reject("MAC address looks wrong. Use AA:BB:CC:DD:EE:FF.");
            return;
        }
        executor.execute(() -> {
            byte[] packet = magicPacket(macBytes);
            int sent = 0;
            int targets = 0;
            List<DatagramSocket> sockets = new ArrayList<>();
            try {
                InetAddress global = InetAddress.getByName("255.255.255.255");
                try {
                    Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                    while (interfaces != null && interfaces.hasMoreElements()) {
                        NetworkInterface ni = interfaces.nextElement();
                        if (!ni.isUp() || ni.isLoopback()) continue;
                        String name = ni.getName();
                        boolean wifi = name != null && (name.startsWith("wlan") || name.startsWith("eth")
                            || name.startsWith("ap") || name.startsWith("swlan"));
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            InetAddress local = ia.getAddress();
                            if (local == null || local.getAddress() == null || local.getAddress().length != 4) continue;
                            if (local.isLoopbackAddress()) continue;
                            if (isVpnName(name) && !wifi) continue;
                            InetAddress broadcast = ia.getBroadcast() != null ? ia.getBroadcast() : global;
                            try {
                                DatagramSocket socket = new DatagramSocket(null);
                                socket.setReuseAddress(true);
                                socket.setBroadcast(true);
                                socket.bind(new InetSocketAddress(local, 0));
                                boolean used = false;
                                for (int port : new int[]{9, 7}) {
                                    for (int i = 0; i < 3; i++) {
                                        try {
                                            socket.send(new DatagramPacket(packet, packet.length, broadcast, port));
                                            sent++;
                                            used = true;
                                        } catch (Exception ignored) { /* try next packet */ }
                                    }
                                }
                                if (used) {
                                    targets++;
                                    sockets.add(socket);
                                } else {
                                    socket.close();
                                }
                            } catch (Exception ignored) { /* skip this interface */ }
                        }
                    }
                } catch (Exception ignored) { /* fall back to the global broadcast below */ }

                if (sent == 0) {
                    DatagramSocket socket = new DatagramSocket(null);
                    socket.setReuseAddress(true);
                    socket.setBroadcast(true);
                    socket.bind(new InetSocketAddress(0));
                    for (int port : new int[]{9, 7}) {
                        for (int i = 0; i < 3; i++) {
                            try {
                                socket.send(new DatagramPacket(packet, packet.length, global, port));
                                sent++;
                            } catch (Exception ignored) { /* ignore */ }
                        }
                    }
                    socket.close();
                }
            } catch (Exception ignored) { /* no network */ }
            for (DatagramSocket socket : sockets) {
                try { socket.close(); } catch (Exception ignored) { /* ignore */ }
            }
            if (sent == 0) {
                call.reject("The phone could not send the wake signal. Check that Wi-Fi is on.");
                return;
            }
            JSObject result = new JSObject();
            result.put("sent", sent);
            result.put("targets", targets);
            call.resolve(result);
        });
    }
}
