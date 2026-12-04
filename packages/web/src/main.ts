import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import './style.css';

interface Info {
  name: string;
  version: string;
  modelVersion: string;
  config: Record<string, unknown>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

async function showInfo(): Promise<void> {
  const target = document.getElementById('info');
  if (target === null) return;
  try {
    const res = await fetch('/api/info');
    const info = (await res.json()) as Info;
    const rows: [string, unknown][] = [
      ['Version', info.version],
      ['Model', info.modelVersion],
      ...Object.entries(info.config),
    ];
    target.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', k), el('dd', String(v))]));
  } catch {
    target.replaceChildren(el('dt', 'Status'), el('dd', 'server not reachable'));
  }
}

function showChart(): void {
  const target = document.getElementById('chart');
  if (target === null) return;
  const now = Math.floor(Date.now() / 1000);
  const data: uPlot.AlignedData = [
    [now - 3 * 3600, now],
    [null, null],
  ];
  const chart = new uPlot(
    {
      width: target.clientWidth,
      height: 300,
      scales: { y: { range: [40, 400] } },
      series: [{}, { label: 'Glucose (mg/dL)', stroke: '#2f6fde', width: 2 }],
    },
    data,
    target,
  );
  new ResizeObserver(() => chart.setSize({ width: target.clientWidth, height: 300 })).observe(
    target,
  );
}

showChart();
void showInfo();
