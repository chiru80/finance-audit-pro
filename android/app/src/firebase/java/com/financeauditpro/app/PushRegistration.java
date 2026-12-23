package com.financeauditpro.app;

import com.getcapacitor.PluginCall;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessaging;

final class PushRegistration {
    static boolean available() { return true; }

    static void token(PluginCall call) {
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful()) { call.reject("Unable to register with Firebase."); return; }
            JSObject response = new JSObject();
            response.put("token", task.getResult());
            call.resolve(response);
        });
    }
}
