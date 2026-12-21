import { useState } from 'react';
import { createRoot } from 'react-dom/client';

type Route = '/' | '/settings' | '/billing';
const ROUTES: [Route, string][] = [
  ['/', 'Reports'],
  ['/settings', 'Settings'],
  ['/billing', 'Billing'],
];

const REPORTS = [
  ['Revenue by region', 'Bo Mensah', '12,480'],
  ['Churned accounts', 'Ada Park', '318'],
  ['Invoices overdue 30+ days', 'Cy Naidoo', '1,042'],
  ['Seats by plan', 'Bo Mensah', '6,905'],
];

/** A React component, so pinning can report its name (C-03). */
function ExportButton({ onExport }: { onExport: () => void }) {
  return (
    <button type="button" className="primary" id="export" onClick={onExport}>
      Export CSV
    </button>
  );
}
ExportButton.displayName = 'ExportButton';

function Reports() {
  const [exports, setExports] = useState(0);
  const exportCsv = () => {
    setExports((n) => n + 1);
    fetch('/api/export?region=EMEA&token=sk_live_123')
      .then((res) => {
        if (!res.ok) console.error('Export failed', new Error(`HTTP ${res.status}`));
      })
      .catch(() => {});
  };
  return (
    <>
      <div className="toolbar">
        <h1>Reports</h1>
        <button
          type="button"
          className="secondary"
          id="slow"
          onClick={() => void fetch('/api/slow?id=7')}
        >
          Load archive
        </button>
        <button
          type="button"
          className="secondary"
          id="crash"
          onClick={() => {
            throw new TypeError("Cannot read properties of undefined (reading 'rows')");
          }}
        >
          Refresh
        </button>
        <ExportButton onExport={exportCsv} />
      </div>
      <p id="export-count">Exports started: {exports}</p>
      <table>
        <thead>
          <tr>
            <th>Report</th>
            <th>Owner</th>
            <th>Rows</th>
          </tr>
        </thead>
        <tbody>
          {REPORTS.map(([name, owner, rows]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{owner}</td>
              <td>{rows}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tall" />
    </>
  );
}

function Settings() {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <h1>Settings</h1>
      <form
        id="profile"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(true);
        }}
      >
        <label>
          Email
          <input id="host-email" type="email" name="email" />
        </label>
        <label>
          Password
          <input id="host-password" type="password" name="password" />
        </label>
        <label>
          Notes
          <textarea id="host-notes" name="notes" />
        </label>
        <button type="submit" className="primary">
          Save
        </button>
        {saved && <p role="status">Saved</p>}
      </form>
    </>
  );
}

function Billing() {
  return (
    <>
      <h1>Billing</h1>
      <div className="card" data-private id="card-on-file">
        Card ending 4242 · Expires 09/29 · Jane Example
      </div>
      <div className="card billing-details" id="iban">
        IBAN GB82 WEST 1234 5698 7654 32
      </div>
    </>
  );
}

function App() {
  const [route, setRoute] = useState<Route>(location.pathname as Route);
  const go = (to: Route) => (e: { preventDefault(): void }) => {
    e.preventDefault();
    history.pushState({}, '', to);
    setRoute(to);
  };
  return (
    <div className="shell">
      <nav aria-label="Northwind">
        <strong style={{ padding: '4px 10px 16px' }}>Northwind</strong>
        {ROUTES.map(([to, label]) => (
          <a key={to} href={to} aria-current={route === to ? 'page' : undefined} onClick={go(to)}>
            {label}
          </a>
        ))}
      </nav>
      <main>
        {route === '/settings' ? <Settings /> : route === '/billing' ? <Billing /> : <Reports />}
      </main>
    </div>
  );
}

addEventListener('popstate', () => location.reload());
createRoot(document.getElementById('app') as HTMLElement).render(<App />);
