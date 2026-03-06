import { useEffect, useRef } from 'react'
import {
  createChart,
  ColorType,
  CandlestickSeries,
  LineSeries,
} from 'lightweight-charts'

type Side = 'Bid' | 'Ask'

type DensityForChart = {
  side: Side
  price: number
}

type MiniChartProps = {
  symbol: string
  exchange: string
  type: 'Spot' | 'Futures'
  densities?: DensityForChart[]
}

type Candle = {
  time: number
  open: number
  high: number
  low: number
  close: number
}

const mockCandles: Candle[] = Array.from({ length: 40 }).map((_, i) => {
  const base = 100 + i
  const open = base + Math.sin(i / 3) * 2
  const close = open + (Math.random() - 0.5) * 2
  const high = Math.max(open, close) + Math.random() * 2
  const low = Math.min(open, close) - Math.random() * 2

  return {
    time: (Math.floor(Date.now() / 60000) - (40 - i)) * 60,
    open,
    high,
    low,
    close,
  }
})

export function MiniChart({ symbol, exchange, type, densities }: MiniChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#a3a3c2',
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        timeVisible: true,
        secondsVisible: false,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        vertLine: { color: 'rgba(255, 255, 255, 0.15)' },
        horzLine: { color: 'rgba(255, 255, 255, 0.15)' },
      },
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#1db954',
      downColor: '#e94560',
      borderVisible: false,
      wickUpColor: '#1db954',
      wickDownColor: '#e94560',
    })
    candleSeries.setData(mockCandles)

    const from = mockCandles[0]?.time ?? 0
    const to = mockCandles[mockCandles.length - 1]?.time ?? 0

    if (densities && densities.length > 0) {
      densities.forEach((d) => {
        const lineSeries = chart.addSeries(LineSeries, {
          color: d.side === 'Bid' ? 'rgba(0, 255, 135, 0.9)' : 'rgba(255, 99, 132, 0.9)',
          lineWidth: 1,
          priceLineVisible: false,
        })
        lineSeries.setData([
          { time: from, value: d.price },
          { time: to, value: d.price },
        ])
      })
    }

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        chart.applyOptions({ width, height })
      }
    })

    resizeObserver.observe(containerRef.current)

    return () => {
      resizeObserver.disconnect()
      chart.remove()
    }
  }, [symbol, exchange, type, densities])

  return <div ref={containerRef} className="mini-chart__canvas" />
}

