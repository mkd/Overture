import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { START_CANONICAL_FEN } from '@overture/core';
import { describe, expect, test } from 'bun:test';
import { EngineBusyError, HyperionPool } from '../src/engine/hyperion-pool';
import { collectBestLines, parseUciInfoLine, pvUciToSan } from '../src/engine/uci-parser';

const LOCAL_HYPERION = resolve(import.meta.dir, '../../../../hyperion/hyperion');
const HAS_LOCAL_HYPERION = existsSync(LOCAL_HYPERION);

describe('Hyperion UCI parser & pool', () => {
  test('normalizes centipawns, mate scores, and WDL to White perspective', () => {
    const blackToMoveFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';
    const parsedBlack = parseUciInfoLine(
      'info depth 12 seldepth 16 multipv 1 score cp -23 wdl 7 948 45 nodes 56718 nps 1260400 time 45 pv c7c5 g1f3 d7d6',
      blackToMoveFen
    );

    expect(parsedBlack).not.toBeNull();
    expect(parsedBlack!.scoreSideCp).toBe(-23);
    expect(parsedBlack!.scoreWhiteCp).toBe(23);
    expect(parsedBlack!.wdlSide).toEqual({ win: 7, draw: 948, loss: 45 });
    expect(parsedBlack!.wdlWhite).toEqual({ win: 45, draw: 948, loss: 7 });
    expect(parsedBlack!.isBound).toBe(false);

    const mateLine = parseUciInfoLine(
      'info depth 8 multipv 1 score mate 3 lowerbound pv d8h4 g2g3 h4e4',
      blackToMoveFen
    );
    expect(mateLine).not.toBeNull();
    expect(mateLine!.scoreSideMate).toBe(3);
    expect(mateLine!.scoreWhiteMate).toBe(-3);
    expect(mateLine!.isBound).toBe(true);
  });

  test('prefers exact non-bound depth over incomplete bound depth and converts PV to SAN', () => {
    const res = collectBestLines({
      canonicalFen: START_CANONICAL_FEN,
      engineVersion: 'Hyperion 1.4',
      requestedDepth: 18,
      requestedMultiPv: 2,
      bestmoveLine: 'bestmove e2e4 ponder e7e5',
      infoLines: [
        'info depth 17 seldepth 24 multipv 1 score cp 34 wdl 67 928 5 nodes 201090 nps 1149085 time 175 pv e2e4 e7e5 g1f3 b8c6',
        'info depth 17 seldepth 22 multipv 2 score cp 24 wdl 46 947 7 nodes 201090 nps 1149085 time 175 pv d2d4 d7d5 c2c4',
        'info depth 18 seldepth 35 multipv 1 score cp 31 lowerbound wdl 60 935 5 nodes 335158 nps 1117193 time 300 pv e2e4 e7e5',
      ],
    });

    expect(res.bestMoveUci).toBe('e2e4');
    expect(res.bestMoveSan).toBe('e4');
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0]?.depth).toBe(17);
    expect(res.lines[0]?.pvSan).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(res.lines[1]?.pvSan).toEqual(['d4', 'd5', 'c4']);
  });

  test('pvUciToSan handles promotions and stops gracefully on invalid continuation', () => {
    const promoFen = '4k3/P7/8/8/8/8/8/4K3 w - -';
    expect(pvUciToSan(promoFen, ['a7a8q', 'e8d7', 'z9z9'])).toEqual(['a8=Q+', 'Kd7']);
  });

  test('bounds concurrency, deduplicates identical in-flight jobs, and enforces queue cap', async () => {
    const fakeUciScript = resolve(import.meta.dir, 'fixtures-fake-uci.sh');
    await Bun.write(
      fakeUciScript,
      `#!/usr/bin/env sh
while IFS= read -r line; do
  case "$line" in
    uci)
      echo "id name Hyperion 1.4-mock"
      echo "uciok"
      ;;
    isready)
      echo "readyok"
      ;;
    go*)
      sleep 0.15
      echo "info depth 10 seldepth 12 multipv 1 score cp 28 wdl 55 935 10 nodes 1000 nps 50000 time 150 pv e2e4 e7e5 g1f3"
      echo "bestmove e2e4 ponder e7e5"
      ;;
    quit)
      exit 0
      ;;
  esac
done
`
    );
    Bun.spawnSync(['chmod', '+x', fakeUciScript]);

    const pool = new HyperionPool({
      binPath: fakeUciScript,
      maxWorkers: 1,
      threads: 1,
      hashMb: 16,
      maxQueue: 2,
      timeoutMs: 5000,
    });

    try {
      const status = await pool.probe();
      expect(status.available).toBe(true);
      expect(status.version).toBe('Hyperion 1.4-mock');

      // Two identical calls should coalesce into one queued execution
      const fen1 = START_CANONICAL_FEN;
      const fen2 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';
      const fen3 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -';
      const fen4 = 'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq -';

      const p1a = pool.analyze({ canonicalFen: fen1, depth: 10, multipv: 1 });
      const p1b = pool.analyze({ canonicalFen: fen1, depth: 10, multipv: 1 });
      expect(p1a).toBe(p1b);

      // Queue slots 1 & 2 occupied while worker spawns/runs; 3rd distinct queued job overflows maxQueue=2
      const p2 = pool.analyze({ canonicalFen: fen2, depth: 10, multipv: 1 });
      await expect(pool.analyze({ canonicalFen: fen3, depth: 10, multipv: 1 })).rejects.toBeInstanceOf(
        EngineBusyError
      );
      await expect(pool.analyze({ canonicalFen: fen4, depth: 10, multipv: 1 })).rejects.toBeInstanceOf(
        EngineBusyError
      );

      const [r1, r2] = await Promise.all([p1a, p2]);
      expect(r1.bestMoveSan).toBe('e4');
      expect(r2.lines[0]?.scoreWhiteCp).toBe(-28);
    } finally {
      await pool.shutdown();
      Bun.spawnSync(['rm', '-f', fakeUciScript]);
    }
  });

  if (HAS_LOCAL_HYPERION) {
    test('runs real local Hyperion 1.4 MultiPV=2 depth=8 analysis when binary is present', async () => {
      const pool = new HyperionPool({
        binPath: LOCAL_HYPERION,
        maxWorkers: 1,
        threads: 1,
        hashMb: 32,
        maxQueue: 4,
        timeoutMs: 10000,
      });

      try {
        const probe = await pool.probe();
        expect(probe.available).toBe(true);
        expect(probe.version).toContain('Hyperion');

        const result = await pool.analyze({
          canonicalFen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -',
          depth: 8,
          multipv: 2,
          movetimeMs: 4000,
        });

        expect(result.lines).toHaveLength(2);
        expect(result.bestMoveUci).toBeTruthy();
        expect(result.bestMoveSan).toBeTruthy();
        expect(result.lines[0]?.pvSan.length).toBeGreaterThan(0);
        const wdl = result.wdlWhite;
        expect(wdl).not.toBeNull();
        expect(wdl!.win + wdl!.draw + wdl!.loss).toBe(1000);
      } finally {
        await pool.shutdown();
      }
    });
  }
});
