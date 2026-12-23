package com.financeauditpro.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.os.Build;
import android.speech.RecognizerIntent;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.UUID;

@CapacitorPlugin(name="FieldTools", permissions={
    @Permission(alias="printer", strings={Manifest.permission.BLUETOOTH_CONNECT}),
    @Permission(alias="notify", strings={Manifest.permission.POST_NOTIFICATIONS})
})
public class FieldToolsPlugin extends Plugin {
    @PluginMethod public void lock(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> activity.configureLock(call.getBoolean("enable", true), ok -> {
            if (ok) call.resolve();
            else call.reject("Authentication required. Use Android 9+ with device security enabled.");
        }));
    }

    @PluginMethod public void speech(PluginCall call) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("language", "en-IN"));
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try { startActivityForResult(call, intent, "speechResult"); }
        catch (Exception unavailable) { call.reject("Speech service unavailable. Type your request."); }
    }

    @ActivityCallback private void speechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        ArrayList<String> words = data == null ? null : data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (result.getResultCode() != Activity.RESULT_OK || words == null || words.isEmpty()) {
            call.reject("No speech captured.");
            return;
        }
        JSObject response = new JSObject();
        response.put("text", words.get(0));
        call.resolve(response);
    }

    @PluginMethod public void push(PluginCall call) {
        if (!PushRegistration.available()) { call.reject("Firebase is not configured in this build."); return; }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED)
            requestPermissionForAlias("notify", call, "registerPush");
        else registerPush(call);
    }

    @PermissionCallback private void registerPush(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED) {
            call.reject("Notification permission denied.");
            return;
        }
        PushRegistration.token(call);
    }

    @PluginMethod public void print(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31 && getPermissionState("printer") != PermissionState.GRANTED)
            requestPermissionForAlias("printer", call, "choosePrinter");
        else choosePrinter(call);
    }

    @PermissionCallback @SuppressLint("MissingPermission")
    private void choosePrinter(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31 && getPermissionState("printer") != PermissionState.GRANTED) {
            call.reject("Bluetooth permission denied.");
            return;
        }
        BluetoothManager manager = getContext().getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null || !adapter.isEnabled()) { call.reject("Turn on Bluetooth first."); return; }
        ArrayList<BluetoothDevice> devices = new ArrayList<>(adapter.getBondedDevices());
        if (devices.isEmpty()) { call.reject("Pair your printer in Android settings first."); return; }
        String[] labels = new String[devices.size()];
        for (int i=0; i<labels.length; i++) labels[i] = devices.get(i).getName()+" · "+devices.get(i).getAddress();
        getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
            .setTitle("Choose a paired ESC/POS printer")
            .setItems(labels, (dialog, index) -> new Thread(() -> send(devices.get(index), call)).start())
            .setOnCancelListener(dialog -> call.reject("Print cancelled.")).show());
    }

    @SuppressLint("MissingPermission")
    private void send(BluetoothDevice printer, PluginCall call) {
        UUID serial = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
        try (BluetoothSocket socket = printer.createRfcommSocketToServiceRecord(serial)) {
            byte[] raw = Base64.decode(call.getString("image",""), Base64.DEFAULT);
            Bitmap original = BitmapFactory.decodeByteArray(raw, 0, raw.length);
            int height = Math.round(384f * original.getHeight() / original.getWidth());
            Bitmap receipt = Bitmap.createScaledBitmap(original, 384, height, true);
            byte[] raster = new byte[48*height];
            for (int y=0; y<height; y++) for (int x=0; x<384; x++) {
                int c = receipt.getPixel(x,y);
                if (Color.alpha(c)>127 && Color.red(c)*3+Color.green(c)*6+Color.blue(c)<1650)
                    raster[y*48+x/8] |= (byte)(128 >> (x%8));
            }
            socket.connect();
            OutputStream out = socket.getOutputStream();
            out.write(new byte[]{27,64,29,118,48,0,48,0,(byte)height,(byte)(height>>8)});
            out.write(raster);
            out.write(new byte[]{10,10,10,10});
            out.flush();
            call.resolve();
        } catch (Exception failure) {
            call.reject("Print failed. Check printer power, pairing and paper.");
        }
    }
}
