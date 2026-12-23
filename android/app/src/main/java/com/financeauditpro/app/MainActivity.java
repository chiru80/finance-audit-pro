package com.financeauditpro.app;

import android.app.AlertDialog;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.view.View;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;
import java.util.function.Consumer;

public class MainActivity extends BridgeActivity {
    private CancellationSignal prompt;
    private boolean locked;
    private boolean started;
    private AlertDialog retry;

    @Override public void onCreate(Bundle state) {
        registerPlugin(FieldToolsPlugin.class);
        super.onCreate(state);
        setLocked(enabled());
    }

    private boolean enabled() {
        return getPreferences(MODE_PRIVATE).getBoolean("requireUnlock", false);
    }

    private void setLocked(boolean value) {
        locked = value;
        getBridge().getWebView().setVisibility(value ? View.INVISIBLE : View.VISIBLE);
        if (enabled()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override public void onStart() {
        super.onStart();
        started = true;
        if (locked && prompt == null) unlock();
    }

    @Override public void onStop() {
        started = false;
        if (enabled()) setLocked(true);
        if (retry != null) retry.dismiss();
        super.onStop();
    }

    private void unlock() {
        authenticate(ok -> {
            if (ok) {
                setLocked(false);
            } else if (started && !isFinishing()) {
                retry = new AlertDialog.Builder(this).setTitle("Finance Audit Pro is locked")
                    .setPositiveButton("Try again", (dialog, which) -> unlock())
                    .setNegativeButton("Exit", (dialog, which) -> finish())
                    .setCancelable(false).show();
            }
        });
    }

    void configureLock(boolean enable, Consumer<Boolean> done) {
        if (locked || !started) { done.accept(false); return; }
        authenticate(ok -> {
            if (ok) {
                getPreferences(MODE_PRIVATE).edit().putBoolean("requireUnlock", enable).apply();
                setLocked(false);
            }
            done.accept(ok);
        });
    }

    @SuppressWarnings("deprecation")
    private void authenticate(Consumer<Boolean> done) {
        if (Build.VERSION.SDK_INT < 28 || prompt != null) { done.accept(false); return; }
        CancellationSignal current = new CancellationSignal();
        prompt = current;
        Consumer<Boolean> finishPrompt = ok -> {
            if (prompt != current) return;
            prompt = null;
            done.accept(ok);
        };
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
            .setTitle("Unlock Finance Audit Pro");
        if (Build.VERSION.SDK_INT >= 29) builder.setDeviceCredentialAllowed(true);
        else builder.setNegativeButton("Cancel", getMainExecutor(), (dialog, which) -> finishPrompt.accept(false));
        builder.build().authenticate(current, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                finishPrompt.accept(true);
            }
            @Override public void onAuthenticationError(int code, CharSequence message) {
                finishPrompt.accept(false);
            }
        });
    }
}
