import './ui/style.css';
import { Game } from './app/game';

const ui = document.getElementById('ui')!, canvas = document.getElementById('view') as HTMLCanvasElement;
try {
  const g = new Game(ui, canvas);
  // Zugriff für automatisierte Tests und Fehlersuche
  (window as unknown as { breitseite: Game }).breitseite = g;
  document.getElementById('boot')?.remove();
} catch (e) {
  console.error(e);
  const b = document.getElementById('boot');
  if (b) b.innerHTML = '<h1>Breitseite</h1><p>Das Spiel braucht WebGL 2. Bitte Hardwarebeschleunigung aktivieren oder einen aktuellen Browser verwenden.</p>';
}
