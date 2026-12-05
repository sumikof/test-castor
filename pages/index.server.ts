import { defineHandler } from 'void';

/** `/`: middleware/05 sends it to /setup before setup; then /projects or /login (302, legacy). */
export const loader = defineHandler((c) => c.redirect(c.get('currentUser') ? '/projects' : '/login', 302));
