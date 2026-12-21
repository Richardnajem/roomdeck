package com.richardnajem.roomdeck;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Finds the RoomDeck bridge on the local Wi-Fi.
 * Sends a UDP broadcast on port 45678; the PC bridge answers with its HTTPS port.
 */
@CapacitorPlugin(name = "BridgeDiscovery")
public class BridgeDiscoveryPlugin extends Plugin {
    private static final int DISCOVERY_PORT = 45678;
    private static final String REQUEST = "ROOMDECK_DISCOVER";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void discover(PluginCall call) {
        executor.execute(() -> {
            JSObject result = new JSObject();
            String url = "";
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                socket.setSoTimeout(400);
                byte[] payload = REQUEST.getBytes(StandardCharsets.UTF_8);

                List<InetAddress> targets = new ArrayList<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                try {
                    Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                    while (interfaces != null && interfaces.hasMoreElements()) {
                        NetworkInterface ni = interfaces.nextElement();
                        if (!ni.isUp() || ni.isLoopback()) continue;
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            InetAddress broadcast = ia.getBroadcast();
                            if (broadcast != null && !targets.contains(broadcast)) targets.add(broadcast);
                        }
                    }
                } catch (Exception ignored) { /* fall back to the global broadcast address */ }

                for (InetAddress target : targets) {
                    try {
                        socket.send(new DatagramPacket(payload, payload.length, target, DISCOVERY_PORT));
                    } catch (Exception ignored) { /* try the next interface */ }
                }

                long deadline = System.currentTimeMillis() + 3000;
                byte[] buffer = new byte[1024];
                while (url.isEmpty() && System.currentTimeMillis() < deadline) {
                    try {
                        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                        socket.receive(packet);
                        String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8).trim();
                        JSONObject reply = new JSONObject(text);
                        if ("roomdeck".equals(reply.optString("type"))) {
                            int httpsPort = reply.optInt("httpsPort", 0);
                            if (httpsPort > 0) {
                                url = "https://" + packet.getAddress().getHostAddress() + ":" + httpsPort;
                            }
                        }
                    } catch (Exception ignored) { /* timeout or bad packet: keep listening */ }
                }
            } catch (Exception ignored) { /* no network: return an empty url */ }
            result.put("url", url);
            call.resolve(result);
        });
    }
}
