import type { Routes } from '@angular/router';
import { adminGuard } from './auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    redirectTo: '/dashboard',
    pathMatch: 'full',
  },
  {
    path: 'login',
    loadComponent: () => import('./auth/login.component').then((m) => m.LoginComponent),
  },
  {
    // Registration is closed: the workspace is provisioned for a single owner account.
    // Keep the path as a redirect so old links do not dead-end.
    path: 'signup',
    redirectTo: 'login',
    pathMatch: 'full',
  },
  {
    path: 'auth/callback',
    loadComponent: () =>
      import('./auth/oauth-callback.component').then((m) => m.OauthCallbackComponent),
  },
  {
    path: 'dashboard',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./dashboard/premium-dashboard.component').then((m) => m.PremiumDashboardComponent),
  },
  {
    path: 'customers',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./customers/customer-list.component').then((m) => m.CustomerListComponent),
  },
  {
    path: 'customers/new',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./customers/customer-form.component').then((m) => m.CustomerFormComponent),
  },
  {
    path: 'customers/:id',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./customers/customer-detail.component').then((m) => m.CustomerDetailComponent),
  },
  {
    path: 'customers/:id/edit',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./customers/customer-form.component').then((m) => m.CustomerFormComponent),
  },
  {
    path: 'villages',
    canActivate: [adminGuard],
    loadComponent: () => import('./villages/villages.component').then((m) => m.VillagesComponent),
  },
  {
    path: 'collections',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./collections/collection-entry.component').then((m) => m.CollectionEntryComponent),
  },
  {
    path: 'outbox',
    canActivate: [adminGuard],
    loadComponent: () => import('./collections/outbox.component').then((m) => m.OutboxComponent),
  },
  {
    path: 'ledger',
    canActivate: [adminGuard],
    loadComponent: () => import('./ledger/ledger.component').then((m) => m.LedgerComponent),
  },
  {
    path:'operations',canActivate:[adminGuard],loadComponent:()=>import('./operations/operations').then(m=>m.OperationsComponent),
  },
  {
    path: 'reports',
    canActivate: [adminGuard],
    loadComponent: () => import('./reports/reports.component').then((m) => m.ReportsComponent),
  },
  {
    path: 'online-payments',
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./online-payments/online-payments.component').then((m) => m.OnlinePaymentsComponent),
  },
  {
    path: 'audit-log',
    canActivate: [adminGuard],
    loadComponent: () => import('./audit-log/audit-log.component').then((m) => m.AuditLogComponent),
  },
  {
    path: 'settings',
    canActivate: [adminGuard],
    loadComponent: () => import('./settings/settings.component').then((m) => m.SettingsComponent),
  },
  {
    path: '**',
    redirectTo: '/dashboard',
  },
];
