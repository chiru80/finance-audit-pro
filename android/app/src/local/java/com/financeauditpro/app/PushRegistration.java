package com.financeauditpro.app;

import com.getcapacitor.PluginCall;

final class PushRegistration {
    static boolean available() { return false; }
    static void token(PluginCall call) { call.reject("Firebase is not configured."); }
}
