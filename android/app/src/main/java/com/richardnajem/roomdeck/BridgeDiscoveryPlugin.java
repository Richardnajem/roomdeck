package com.richardnajem.roomdeck;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Finds the RoomDeck bridge on the local Wi-Fi.
 *
 * Sends ROOMDECK_DISCOVER on port 45678 from every usable network interface (Wi-Fi,
 * Ethernet, hotspot) so a phone VPN cannot swallow the broadcast. The reply lists
 * every URL the PC has; all of them are returned so the app can pick the one that
 * answers. Falls back to the global broadcast address and the reply source address.
 */
@CapacitorPlugin(name = "BridgeDiscovery")
public class BridgeDiscoveryPlugin extends Plugin {
    private static final int DISCOVERY_PORT = 45678;
    private static final String REQUEST = "ROOMDECK_DISCOVER";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static boolean isVpnName(String name) {
        if (name == null) return false;
        String n = name.toLowerCase();
        return n.startsWith("tun") || n.startsWith("ppp") || n.startsWith("wg")
            || n.startsWith("ipsec") || n.startsWith("tap") || n.contains("vpn");
    }

    @PluginMethod
    public void discover(PluginCall call) {
        executor.execute(() -> {
            JSObject result = new JSObject();
            Set<String> urls = new LinkedHashSet<>();
            List<DatagramSocket> sockets = new ArrayList<>();
            try {
                byte[] payload = REQUEST.getBytes(StandardCharsets.UTF_8);

                // One socket per interface, bound to that interface's own address, so the
                // request leaves on the right network card even when a VPN is connected.
                try {
                    Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                    while (interfaces != null && interfaces.hasMoreElements()) {
                        NetworkInterface ni = interfaces.nextElement();
                        if (!ni.isUp() || ni.isLoopback()) continue;
                        String name = ni.getName();
                        boolean wifi = name != null && (name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("ap") || name.startsWith("swlan"));
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            InetAddress local = ia.getAddress();
                            if (local == null || local.getAddress() == null || local.getAddress().length != 4) continue;
                            if (local.isLoopbackAddress()) continue;
                            if (local.isLinkLocalAddress() && ia.getBroadcast() == null) continue;
                            if (isVpnName(name) && !wifi) continue;
                            InetAddress broadcast = ia.getBroadcast();
                            try {
                                DatagramSocket socket = new DatagramSocket(null);
                                socket.setReuseAddress(true);
                                socket.setBroadcast(true);
                                socket.bind(new InetSocketAddress(local, 0));
                                boolean sent = false;
                                if (broadcast != null) {
                                    try {
                                        socket.send(new DatagramPacket(payload, payload.length, broadcast, DISCOVERY_PORT));
                                        sent = true;
                                    } catch (Exception ignored) { /* try global broadcast below */ }
                                }
                                if (!sent) {
                                    try {
                                        socket.send(new DatagramPacket(payload, payload.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_PORT));
                                        sent = true;
                                    } catch (Exception ignored) { /* try next interface */ }
                                }
                                if (sent) {
                                    socket.setSoTimeout(400);
                                    sockets.add(socket);
                                } else {
                                    socket.close();
                                }
                            } catch (Exception ignored) { /* skip this interface */ }
                        }
                    }
                } catch (Exception ignored) { /* fall back to the global broadcast address */ }

                // Plain socket as a fallback (also covers hotspot / unusual interfaces).
                try {
                    DatagramSocket socket = new DatagramSocket(null);
                    socket.setReuseAddress(true);
                    socket.setBroadcast(true);
                    socket.bind(new InetSocketAddress(0));
                    socket.setSoTimeout(400);
                    try {
                        socket.send(new DatagramPacket(payload, payload.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_PORT));
                    } catch (Exception ignored) { /* keep the interface sockets */ }
                    sockets.add(socket);
                } catch (Exception ignored) { /* ignore */ }

                long deadline = System.currentTimeMillis() + 3500;
                while (System.currentTimeMillis() < deadline && urls.isEmpty()) {
                    for (DatagramSocket socket : sockets) {
                        try {
                            byte[] buffer = new byte[2048];
                            DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                            socket.receive(packet);
                            String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8).trim();
                            JSONObject reply = new JSONObject(text);
                            if (!"roomdeck".equals(reply.optString("type"))) continue;
                            int httpsPort = reply.optInt("httpsPort", 0);
                            JSONArray list = reply.optJSONArray("urls");
                            if (list != null) {
                                for (int i = 0; i < list.length(); i++) {
                                    String u = list.optString(i, "");
                                    if (u.startsWith("https://")) urls.add(u);
                                }
                            }
                            if (httpsPort > 0 && packet.getAddress() != null) {
                                urls.add("https://" + packet.getAddress().getHostAddress() + ":" + httpsPort);
                            }
                        } catch (Exception ignored) { /* timeout or bad packet: keep listening */ }
                    }
                }
            } catch (Exception ignored) { /* no network: return empty lists */ }
            for (DatagramSocket socket : sockets) {
                try { socket.close(); } catch (Exception ignored) { /* ignore */ }
            }
            List<String> ordered = new ArrayList<>(urls);
            result.put("url", ordered.isEmpty() ? "" : ordered.get(0));
            JSONArray array = new JSONArray();
            for (String u : ordered) array.put(u);
            result.put("urls", array);
            call.resolve(result);
        });
    }
}
