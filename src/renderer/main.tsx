// Boot: build the services (real modules, or the dev mocks with ?mock=1 on the dev server),
// bind them to the store, then render. Any failure is shown full-screen with the real message.
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { bindServices } from './state/bind';
import { setServices, type Services } from './state/services';
import { App, BootScreen } from './ui/App';
import { errorMessage } from './ui/format';

const root = createRoot(document.getElementById('root')!);

async function createServices(): Promise<Services> {
  // The mock harness exists only in dev builds; production code never imports it.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) {
    const { createMockServices } = await import('./dev/mocks');
    return createMockServices();
  }
  const { createRealServices } = await import('./state/real-services');
  return createRealServices();
}

async function boot() {
  root.render(<BootScreen message="Starting the audio engine…" />);
  try {
    setServices(await createServices());
    await bindServices();
    root.render(<App />);
  } catch (e) {
    console.error(e);
    const detail = e instanceof Error && e.stack ? e.stack : errorMessage(e);
    root.render(<BootScreen error message={`YouTube DJ couldn't start.\n\n${detail}`} />);
  }
}

void boot();
