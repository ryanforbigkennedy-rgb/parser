import './App.css'
import { MiniChart } from './MiniChart'
import { useEffect, useState } from 'react'

type Side = 'Bid' | 'Ask'

export type Density = {
  id: string
  exchange: 'BI' | 'BY' | 'OK' | 'BG' | 'HT' | 'GT'
  type: 'Spot' | 'Futures'
  symbol: string
  side: Side
  price: number
  distancePercent: number
  volumeUsd: number
  ageLabel: string
  isNew: boolean
  isLongLived: boolean
}

type MiniChart = {
  id: string
  exchange: Density['exchange']
  type: Density['type']
  symbol: string
}

const mockMiniCharts: MiniChart[] = [
  { id: 'mc1', exchange: 'BI', type: 'Futures', symbol: 'BTCUSDT' },
  { id: 'mc2', exchange: 'BY', type: 'Futures', symbol: 'ETHUSDT' },
  { id: 'mc3', exchange: 'OK', type: 'Futures', symbol: 'SOLUSDT' },
  { id: 'mc4', exchange: 'BI', type: 'Spot', symbol: 'SUIUSDT' },
  { id: 'mc5', exchange: 'BY', type: 'Spot', symbol: 'XRPUSDT' },
  { id: 'mc6', exchange: 'OK', type: 'Futures', symbol: 'DOGEUSDT' },
  { id: 'mc7', exchange: 'BG', type: 'Futures', symbol: 'BNBUSDT' },
  { id: 'mc8', exchange: 'HT', type: 'Spot', symbol: 'LINKUSDT' },
]

const distanceBuckets = [0.5, 1, 1.5, 2, 2.5, 3]

type LevelRow = {
  key: string
  label: string
  side: Side | 'center'
  distance: number | null
}

const levelRows: LevelRow[] = [
  ...distanceBuckets
    .slice()
    .reverse()
    .map<LevelRow>((d) => ({ key: `ask-${d}`, label: `${d}%`, side: 'Ask', distance: d })),
  { key: 'center', label: '0%', side: 'center', distance: null },
  ...distanceBuckets.map<LevelRow>((d) => ({
    key: `bid-${d}`,
    label: `-${d}%`,
    side: 'Bid',
    distance: d,
  })),
]

function App() {
  const [densities, setDensities] = useState<Density[]>([])

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('http://localhost:4000/api/densities')
        const data: Density[] = await res.json()
        setDensities(data)
      } catch {
        // ignore for now
      }
    }

    load()
    const id = setInterval(load, 3000)
    return () => clearInterval(id)
  }, [])

  const densitiesByLevel = levelRows.map((row) => {
    if (row.side === 'center' || row.distance === null) {
      return { row, items: [] as Density[] }
    }

    const distance = row.distance as number

    const items = densities.filter(
      (d) =>
        d.side === row.side &&
        d.distancePercent >= distance - 0.25 &&
        d.distancePercent < distance + 0.25,
    )

    return { row, items }
  })

  return (
    <div className="app-root">
      <main className="density-map">
        <header className="density-map__header">
          <span className="density-map__title">Карта плотностей</span>
        </header>
        <div className="density-map__body">
          <div className="density-map__gradient" />
          <div className="density-map__levels">
            {densitiesByLevel.map(({ row, items }) => (
              <div key={row.key} className="density-map__row">
                <div className="density-map__level-label">{row.label}</div>
                <div className="density-map__chips">
                  {items.map((d) => (
                    <button
                      key={d.id}
                      className={[
                        'density-chip',
                        d.side === 'Bid' ? 'density-chip--bid' : 'density-chip--ask',
                        d.isNew ? 'density-chip--new' : '',
                        d.isLongLived ? 'density-chip--long' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <span className="density-chip__exchange">
                        {d.exchange}-{d.type === 'Futures' ? 'F' : 'S'}
                      </span>
                      <span className="density-chip__symbol">{d.symbol}</span>
                      <span className="density-chip__volume">
                        {Math.round(d.volumeUsd / 1000)}K
                      </span>
                      <span className="density-chip__age">{d.ageLabel}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  )
}

export default App
