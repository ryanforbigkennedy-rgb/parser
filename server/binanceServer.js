import WebSocket from 'ws'
import express from 'express'
import cors from 'cors'

const PORT = 4000

// Markets: Binance Futures USDT and Spot USDT (start with a few symbols)
const FUTURES_STREAMS = ['btcusdt', 'ethusdt', 'suiusdt'].map(
  (s) => `${s}@depth20@100ms`,
)

const EXCHANGE_ID = 'BI'

// Per-market state
const markets = {}

function getMarketKey(type, symbol) {
  return `${type}-${symbol}`
}

function ensureMarket(type, symbol) {
  const key = getMarketKey(type, symbol)
  if (!markets[key]) {
    markets[key] = {
      exchange: EXCHANGE_ID,
      type,
      symbol,
      bprUsd: 0,
      volumeHistory: [],
      densities: new Map(), // key: side+bucket
      bookBids: new Map(),
      bookAsks: new Map(),
    }
  }
  return markets[key]
}

function nowMs() {
  return Date.now()
}

function pushVolumeSample(market, volume) {
  const timestamp = nowMs()
  market.volumeHistory.push({ volume, timestamp })
  const cutoff = timestamp - 60 * 60 * 1000
  market.volumeHistory = market.volumeHistory.filter((v) => v.timestamp >= cutoff)

  if (market.volumeHistory.length >= 5) {
    const arr = market.volumeHistory.map((v) => v.volume).slice().sort((a, b) => a - b)
    const idx = Math.floor(arr.length * 0.75)
    market.bprUsd = arr[idx]
  }
}

function upsertDensity(market, side, distanceBucketPct, price, volumeUsd) {
  const key = `${side}-${distanceBucketPct}`
  const existing = market.densities.get(key)
  const timestamp = nowMs()

  if (!existing) {
    market.densities.set(key, {
      id: `${market.exchange}-${market.type}-${market.symbol}-${key}`,
      exchange: market.exchange,
      type: market.type,
      symbol: market.symbol,
      side,
      price,
      distancePercent: distanceBucketPct,
      volumeUsd,
      createdAt: timestamp,
      updatedAt: timestamp,
      initialVolume: volumeUsd,
    })
  } else {
    existing.price = price
    existing.volumeUsd = volumeUsd
    existing.updatedAt = timestamp
  }
}

function flushOldDensities(market) {
  const cutoff = nowMs() - 10 * 60 * 1000
  for (const [key, d] of market.densities.entries()) {
    if (d.updatedAt < cutoff) {
      market.densities.delete(key)
    }
  }
}

// Simple clustering into 0.5% bands within ±3%
const BANDS = [0.5, 1, 1.5, 2, 2.5, 3]

function processDepthUpdate(type, symbol, data) {
  const market = ensureMarket(type, symbol)

  const bidsUpdate = data.bids || data.b || []
  const asksUpdate = data.asks || data.a || []

  if (!bidsUpdate.length || !asksUpdate.length) return

  // maintain simple in-memory book (top 20 levels)
  if (market.bookBids.size === 0 && market.bookAsks.size === 0) {
    // treat first message as snapshot
    for (const [priceStr, qtyStr] of bidsUpdate) {
      const price = parseFloat(priceStr)
      const qty = parseFloat(qtyStr)
      if (qty > 0) {
        market.bookBids.set(price, qty)
      }
    }
    for (const [priceStr, qtyStr] of asksUpdate) {
      const price = parseFloat(priceStr)
      const qty = parseFloat(qtyStr)
      if (qty > 0) {
        market.bookAsks.set(price, qty)
      }
    }
  } else {
    // apply incremental updates
    for (const [priceStr, qtyStr] of bidsUpdate) {
      const price = parseFloat(priceStr)
      const qty = parseFloat(qtyStr)
      if (qty === 0) {
        market.bookBids.delete(price)
      } else {
        market.bookBids.set(price, qty)
      }
    }
    for (const [priceStr, qtyStr] of asksUpdate) {
      const price = parseFloat(priceStr)
      const qty = parseFloat(qtyStr)
      if (qty === 0) {
        market.bookAsks.delete(price)
      } else {
        market.bookAsks.set(price, qty)
      }
    }
  }

  if (market.bookBids.size === 0 || market.bookAsks.size === 0) return

  let bestBid = 0
  for (const [price, qty] of market.bookBids.entries()) {
    if (qty > 0 && price > bestBid) bestBid = price
  }
  let bestAsk = Number.POSITIVE_INFINITY
  for (const [price, qty] of market.bookAsks.entries()) {
    if (qty > 0 && price < bestAsk) bestAsk = price
  }

  if (!isFinite(bestBid) || !isFinite(bestAsk)) return
  const mid = (bestBid + bestAsk) / 2
  if (!isFinite(mid) || mid <= 0) return

  const minPrice = mid * 0.97
  const maxPrice = mid * 1.03

  const bandVolumes = {
    Bid: new Map(),
    Ask: new Map(),
  }

  function addToBand(side, distancePct, volumeUsd, price) {
    if (distancePct <= 0 || distancePct > 3) return
    // snap to nearest band center
    let nearest = BANDS[0]
    let minDiff = Math.abs(distancePct - nearest)
    for (const b of BANDS) {
      const diff = Math.abs(distancePct - b)
      if (diff < minDiff) {
        minDiff = diff
        nearest = b
      }
    }
    const key = nearest
    const prev = bandVolumes[side].get(key)
    if (!prev) {
      bandVolumes[side].set(key, { volumeUsd, price })
    } else {
      prev.volumeUsd += volumeUsd
      // среднюю цену слегка подтягиваем к новому уровню
      prev.price = (prev.price + price) / 2
    }
  }

  for (const [price, qty] of market.bookBids.entries()) {
    if (!qty || price < minPrice || price > maxPrice) continue
    const volumeUsd = price * qty
    const distancePct = ((mid - price) / mid) * 100
    addToBand('Bid', distancePct, volumeUsd, price)
  }

  for (const [price, qty] of market.bookAsks.entries()) {
    if (!qty || price < minPrice || price > maxPrice) continue
    const volumeUsd = price * qty
    const distancePct = ((price - mid) / mid) * 100
    addToBand('Ask', distancePct, volumeUsd, price)
  }

  // Update densities and BPR
  bandVolumes.Bid.forEach((v, band) => {
    if (v.volumeUsd >= 100_000) {
      pushVolumeSample(market, v.volumeUsd)
      upsertDensity(market, 'Bid', band, v.price, v.volumeUsd)
    }
  })
  bandVolumes.Ask.forEach((v, band) => {
    if (v.volumeUsd >= 100_000) {
      pushVolumeSample(market, v.volumeUsd)
      upsertDensity(market, 'Ask', band, v.price, v.volumeUsd)
    }
  })

  flushOldDensities(market)
}

function startFuturesStream() {
  const streamStr = FUTURES_STREAMS.join('/')
  const url = `wss://fstream.binance.com/stream?streams=${streamStr}`
  const ws = new WebSocket(url)

  ws.on('open', () => {
    console.log('Binance futures stream connected')
  })

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString())
      if (!msg || !msg.stream || !msg.data) return
      const stream = msg.stream
      const [symbolPart] = stream.split('@')
      const symbol = symbolPart.toUpperCase()
      processDepthUpdate('Futures', symbol, msg.data)
    } catch (e) {
      console.error('Error processing futures message', e)
    }
  })

  ws.on('close', () => {
    console.log('Binance futures stream closed, reconnecting in 3s')
    setTimeout(startFuturesStream, 3000)
  })

  ws.on('error', (err) => {
    console.error('Binance futures stream error', err)
    ws.close()
  })
}

function buildApiDensity(raw, bprUsd) {
  const multiple = bprUsd > 0 ? raw.volumeUsd / bprUsd : 0
  if (raw.volumeUsd < 100_000) {
    return null
  }

  const ageMs = nowMs() - raw.createdAt
  const isLongLived = ageMs >= 5 * 60 * 1000
  const isNew = ageMs <= 3 * 60 * 1000 || raw.volumeUsd / (raw.initialVolume || raw.volumeUsd) >= 3

  const ageMinutes = Math.floor(ageMs / 60000)
  const ageSeconds = Math.floor((ageMs % 60000) / 1000)
  const ageLabel = `${ageMinutes}m ${ageSeconds.toString().padStart(2, '0')}s`

  return {
    id: raw.id,
    exchange: raw.exchange,
    type: raw.type,
    symbol: raw.symbol,
    side: raw.side,
    price: raw.price,
    distancePercent: raw.distancePercent,
    volumeUsd: raw.volumeUsd,
    multiple,
    ageLabel,
    isNew,
    isLongLived,
  }
}

function startHttpServer() {
  const app = express()
  app.use(cors())

  app.get('/api/densities', (req, res) => {
    const all = []
    for (const key of Object.keys(markets)) {
      const market = markets[key]
      const bprUsd = market.bprUsd || 0
      for (const d of market.densities.values()) {
        const apiDensity = buildApiDensity(d, bprUsd)
        if (apiDensity) {
          all.push(apiDensity)
        }
      }
    }
    // sort: newest and closest to price on top
    all.sort((a, b) => {
      if (a.isNew && !b.isNew) return -1
      if (!a.isNew && b.isNew) return 1
      return a.distancePercent - b.distancePercent
    })
    res.json(all)
  })

  app.get('/api/markets', (req, res) => {
    const marketsList = Object.values(markets).map((m) => ({
      exchange: m.exchange,
      type: m.type,
      symbol: m.symbol,
    }))
    res.json(marketsList)
  })

  app.listen(PORT, () => {
    console.log(`Backend listening on http://localhost:${PORT}`)
  })
}

startFuturesStream()
startHttpServer()

