import { Routes } from '@angular/router';
import { MainMenuComponent } from './features/main-menu/main-menu.component';

export const routes: Routes = [
  {
    path: '',
    component: MainMenuComponent,
  },
  {
    // Solo para diseñar el mapa de La isla.
    path: 'dev/isla',
    loadComponent: () => import('./features/game/island/island-preview.component').then((module) => module.IslandPreviewComponent),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
