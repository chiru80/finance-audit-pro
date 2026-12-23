/**
 * Authentication Guard for Finance Audit Pro
 *
 * Protects routes that require authentication
 */

import { inject } from '@angular/core';
import type { CanActivateFn, CanMatchFn } from '@angular/router';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';
import { SupabaseService } from '../supabase.service';

/**
 * Guard to protect routes that require authentication
 * Redirects to login page if user is not authenticated
 */
export const canAuthenticate: CanActivateFn = () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  if (!authService.isAuthenticated()) {
    router.navigate(['/login']);
    return false;
  }

  return true;
};

/**
 * Guard to check authentication at route matching level
 * Used for lazy-loaded modules
 */
export const authGuard: CanMatchFn = () => {
  const authService = inject(AuthService);

  if (!authService.isAuthenticated()) {
    return false;
  }

  return true;
};

/**
 * Admin guard for owner-only routes.
 * Authentication alone is not enough in a single-owner app: the server-side
 * is_app_owner() check is authoritative because the anon key is public.
 */
export const adminGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  const supabase = inject(SupabaseService);
  const denied = () =>
    router.createUrlTree(['/login'], { queryParams: { error: 'owner_required' } });
  try {
    const user = authService.user() ?? (await supabase.getSession()).data.session?.user;
    if (!user) return router.createUrlTree(['/login']);
    // Only restore offline access for the same previously verified session.
    const key = 'verified-owner';
    if (!navigator.onLine) return sessionStorage.getItem(key) === user.id ? true : denied();
    const { data, error } = await supabase.client.rpc('is_app_owner');
    if (error || data !== true) {
      sessionStorage.removeItem(key);
      if (!error && data === false) await authService.signOut();
      return denied();
    }
    sessionStorage.setItem(key, user.id);
    return true;
  } catch {
    return denied();
  }
};

/**
 * Guest guard for routes that should only be accessible when not logged in
 * (e.g., login page)
 */
export const guestGuard: CanActivateFn = () => {
  const authService = inject(AuthService);

  // If user is not authenticated, allow access
  if (!authService.isAuthenticated()) {
    return true;
  }

  // If user is already authenticated, redirect to dashboard
  const router = inject(Router);
  router.navigate(['/dashboard']);
  return false;
};
