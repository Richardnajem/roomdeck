package com.richardnajem.roomdeck;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

/**
 * Scans a QR code with Google's on-device code scanner (no camera permission needed).
 * Returns { text } with the raw QR content.
 */
@CapacitorPlugin(name = "QrScan")
public class QrScanPlugin extends Plugin {

    @PluginMethod
    public void scan(PluginCall call) {
        try {
            GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .enableAutoZoom()
                .build();
            GmsBarcodeScanning.getClient(getActivity(), options)
                .startScan()
                .addOnSuccessListener(barcode -> {
                    JSObject result = new JSObject();
                    String raw = barcode.getRawValue();
                    result.put("text", raw == null ? "" : raw);
                    call.resolve(result);
                })
                .addOnCanceledListener(() -> call.reject("Scan cancelled"))
                .addOnFailureListener(err -> call.reject(
                    err.getMessage() == null ? "QR scanner is not available on this phone." : err.getMessage()));
        } catch (Exception err) {
            call.reject(err.getMessage() == null ? "QR scanner is not available on this phone." : err.getMessage());
        }
    }
}
