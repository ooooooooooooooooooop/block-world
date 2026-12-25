import { buildMilkTeaFoodSpec, quoteMilkTeaOrder } from './changsha-milktea.mjs';
import { getFoodConsumeAction } from './food-play.mjs';
import {
  createEconomyState,
  debitFoodOrder,
  ECONOMY_CODES,
  updateNightMarketPickup,
} from './economy-core.mjs';
import { buildNightMarketFoodSpec, quoteNightMarketOrder } from './night-market.mjs';

export const FOOD_HANDOFF_CODES = Object.freeze({
  OK: 'OK',
  INVALID_FOOD_ORDER: 'INVALID_FOOD_ORDER',
  INVALID_OPERATION_ID: 'INVALID_OPERATION_ID',
  OUT_OF_SHOP_RANGE: 'OUT_OF_SHOP_RANGE',
  INSUFFICIENT_FUNDS: ECONOMY_CODES.INSUFFICIENT_FUNDS,
  HANDS_FULL: 'HANDS_FULL',
  PURCHASE_CANCELLED: 'PURCHASE_CANCELLED',
  DUPLICATE_OPERATION: ECONOMY_CODES.DUPLICATE_OPERATION,
  DELIVERY_FAILED_REFUNDED: 'DELIVERY_FAILED_REFUNDED',
  DELIVERY_FAILED_REFUND_PENDING: 'DELIVERY_FAILED_REFUND_PENDING',
  DELIVERY_FAILED_TICKET_RESTORED: 'DELIVERY_FAILED_TICKET_RESTORED',
  NIGHT_MARKET_TICKET_NOT_FOUND: 'NIGHT_MARKET_TICKET_NOT_FOUND',
  NIGHT_MARKET_NOT_HELD: 'NIGHT_MARKET_NOT_HELD',
  NO_HELD_FOOD: 'NO_HELD_FOOD',
  DELIVER_NOT_ALLOWED: 'DELIVER_NOT_ALLOWED',
  FOOD_SYSTEM_UNAVAILABLE: 'FOOD_SYSTEM_UNAVAILABLE',
});

const isPlainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isValidOperationId = id => typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id;

function canonicalFingerprint(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalFingerprint).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalFingerprint(value[key])}`).join(',')}}`;
}

function resolvePosition(playerPos, playerPosition) {
  if (typeof playerPosition === 'function') return playerPosition();
  if (playerPosition !== undefined) return playerPosition;
  return typeof playerPos === 'function' ? playerPos() : playerPos;
}

function readBalanceSafe(wallet) {
  if (!wallet || typeof wallet.getBalance !== 'function') return null;
  const value = wallet.getBalance();
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function hasFoodPlayInterface(foodPlay) {
  return Boolean(
    foodPlay
    && typeof foodPlay.hold === 'function'
    && (typeof foodPlay.bite === 'function' || typeof foodPlay.consume === 'function')
    && typeof foodPlay.interrupt === 'function'
    && typeof foodPlay.deliver === 'function'
    && typeof foodPlay.getState === 'function',
  );
}

/**
 * In-memory wallet adapter backed directly by src/economy-core.mjs pure functions.
 * Provides per-order compensating rollback for failed post-payment delivery without
 * overwriting concurrent orders or duplicating ledger/pricing logic.
 */
export function createEconomyCoreWallet(initialState = createEconomyState()) {
  let state = isPlainObject(initialState)
    ? { ...createEconomyState(), ...initialState }
    : createEconomyState();
  const rolledBackFoodTokens = new WeakSet();
  const rolledBackNightMarketTokens = new WeakSet();

  return {
    getState() {
      return state;
    },
    getBalance() {
      return state.balance;
    },
    debitFood({ operationId, kind, order, playerPosition }) {
      const prevState = state;
      const balanceBefore = prevState.balance;
      const res = debitFoodOrder(prevState, {
        operationId,
        kind,
        order,
        playerPosition: () => resolvePosition(undefined, playerPosition),
      });
      if (!res.ok) {
        return {
          ok: false,
          code: res.code,
          replayed: false,
          amount: 0,
          balanceBefore,
          balanceAfter: balanceBefore,
          snapshot: prevState,
          effects: [],
        };
      }
      state = res.snapshot;
      const amount = Math.abs(res.receipt?.amount ?? 0);
      const ticketId = res.ticket?.id ?? (kind === 'night-market' ? `night-market:${operationId}` : null);
      const hadTicketBefore = Boolean(ticketId && Object.hasOwn(prevState.nightMarketTickets ?? {}, ticketId));
      const prevTicket = hadTicketBefore ? prevState.nightMarketTickets[ticketId] : undefined;
      return {
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        replayed: Boolean(res.replayed),
        amount,
        balanceBefore,
        balanceAfter: state.balance,
        snapshot: state,
        receipt: res.receipt ?? null,
        ticket: res.ticket ?? null,
        effects: res.effects ?? [],
        rollbackToken: res.replayed ? null : {
          operationId,
          kind,
          amount,
          ledgerEntryId: res.receipt?.id ?? null,
          ticketId,
          hadTicketBefore,
          prevTicket,
        },
      };
    },
    rollbackFood(rollbackToken) {
      if (
        !rollbackToken
        || typeof rollbackToken.operationId !== 'string'
        || !Number.isSafeInteger(rollbackToken.amount)
        || rollbackToken.amount <= 0
        || rolledBackFoodTokens.has(rollbackToken)
      ) {
        return { ok: false, code: 'ROLLBACK_UNAVAILABLE', refundedYuan: 0, balanceAfter: state.balance };
      }
      const { operationId, kind, amount, ledgerEntryId, ticketId, hadTicketBefore, prevTicket } = rollbackToken;
      const hasOp = Object.hasOwn(state.operations ?? {}, operationId);
      const hasReceipt = Object.hasOwn(state.receipts?.operations ?? {}, operationId);
      if (!hasOp && !hasReceipt) {
        return { ok: false, code: 'ROLLBACK_UNAVAILABLE', refundedYuan: 0, balanceAfter: state.balance };
      }

      const nextBalance = state.balance + amount;
      const nextOperations = { ...(state.operations ?? {}) };
      delete nextOperations[operationId];

      const nextReceiptOps = { ...(state.receipts?.operations ?? {}) };
      delete nextReceiptOps[operationId];

      const nextReceiptBiz = { ...(state.receipts?.business ?? {}) };
      for (const [bizKey, opId] of Object.entries(nextReceiptBiz)) {
        if (opId === operationId) {
          delete nextReceiptBiz[bizKey];
        }
      }

      const currentLedger = Array.isArray(state.ledger) ? state.ledger : [];
      let removedIndex = -1;
      for (let i = currentLedger.length - 1; i >= 0; i -= 1) {
        const entry = currentLedger[i];
        if (
          entry?.meta?.operationId === operationId
          && (ledgerEntryId ? entry.id === ledgerEntryId : entry.kind === kind)
        ) {
          removedIndex = i;
          break;
        }
      }
      const nextLedger = removedIndex === -1
        ? currentLedger
        : currentLedger
          .filter((_, idx) => idx !== removedIndex)
          .map((entry, idx) => (idx >= removedIndex && Number.isSafeInteger(entry?.balanceAfter)
            ? { ...entry, balanceAfter: entry.balanceAfter + amount }
            : entry));

      let nextNightMarketTickets;
      if (ticketId && isPlainObject(state.nightMarketTickets)) {
        nextNightMarketTickets = { ...state.nightMarketTickets };
        if (hadTicketBefore) {
          nextNightMarketTickets[ticketId] = prevTicket;
        } else {
          delete nextNightMarketTickets[ticketId];
        }
      }

      const nextHeldTicketId = ticketId && state.nightMarketHeldTicketId === ticketId
        ? null
        : state.nightMarketHeldTicketId;

      state = {
        ...state,
        balance: nextBalance,
        operations: nextOperations,
        ledger: nextLedger,
        receipts: {
          ...(state.receipts ?? {}),
          operations: nextReceiptOps,
          business: nextReceiptBiz,
        },
        ...(nextNightMarketTickets !== undefined ? { nightMarketTickets: nextNightMarketTickets } : {}),
        ...(nextHeldTicketId !== state.nightMarketHeldTicketId ? { nightMarketHeldTicketId: nextHeldTicketId } : {}),
      };
      rolledBackFoodTokens.add(rollbackToken);

      return {
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        rolledBack: true,
        refundedYuan: amount,
        balanceAfter: state.balance,
        snapshot: state,
      };
    },
    advanceNightMarket({ operationId, action, playerPosition, handsFull, stallId, spotId, anchorId }) {
      const prevState = state;
      const ticketId = `night-market:${operationId}`;
      const hadTicketBefore = Boolean(Object.hasOwn(prevState.nightMarketTickets ?? {}, ticketId));
      const prevTicket = hadTicketBefore ? prevState.nightMarketTickets[ticketId] : undefined;
      const prevHeldTicketId = prevState.nightMarketHeldTicketId ?? null;
      const hadRushRewardBefore = Boolean(Object.hasOwn(prevState.nightMarketRushRewards ?? {}, ticketId));
      const prevRushReward = hadRushRewardBefore ? prevState.nightMarketRushRewards[ticketId] : undefined;
      const res = updateNightMarketPickup(prevState, {
        operationId,
        action,
        playerPosition: () => resolvePosition(undefined, playerPosition),
        handsFull,
        ...(stallId !== undefined ? { stallId } : {}),
        ...(spotId !== undefined ? { spotId } : {}),
        ...(anchorId !== undefined ? { anchorId } : {}),
      });
      if (!res.ok) {
        return { ok: false, code: res.code, replayed: false, snapshot: prevState, ticket: null, effects: [] };
      }
      state = res.snapshot;
      return {
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        replayed: Boolean(res.replayed),
        snapshot: state,
        ticket: res.ticket ?? null,
        effects: res.effects ?? [],
        rollbackToken: res.replayed ? null : {
          operationId,
          action,
          ticketId,
          hadTicketBefore,
          prevTicket,
          prevHeldTicketId,
          hadRushRewardBefore,
          prevRushReward,
        },
      };
    },
    rollbackNightMarket(rollbackToken) {
      if (
        !rollbackToken
        || typeof rollbackToken.ticketId !== 'string'
        || rolledBackNightMarketTokens.has(rollbackToken)
      ) {
        return { ok: false, code: 'ROLLBACK_UNAVAILABLE' };
      }
      if (!isPlainObject(state.nightMarketTickets)) {
        return { ok: false, code: 'ROLLBACK_UNAVAILABLE' };
      }
      const {
        action,
        ticketId,
        hadTicketBefore,
        prevTicket,
        prevHeldTicketId,
        hadRushRewardBefore,
        prevRushReward,
      } = rollbackToken;
      const nextTickets = { ...state.nightMarketTickets };
      if (hadTicketBefore) {
        nextTickets[ticketId] = prevTicket;
      } else {
        delete nextTickets[ticketId];
      }

      let nextHeldTicketId = state.nightMarketHeldTicketId;
      if (action === 'pickup' && state.nightMarketHeldTicketId === ticketId) {
        nextHeldTicketId = prevHeldTicketId ?? null;
      } else if (action === 'eat' && state.nightMarketHeldTicketId == null && prevHeldTicketId === ticketId) {
        nextHeldTicketId = prevHeldTicketId;
      }

      let nextRushRewards;
      if (isPlainObject(state.nightMarketRushRewards)) {
        nextRushRewards = { ...state.nightMarketRushRewards };
        if (hadRushRewardBefore) {
          nextRushRewards[ticketId] = prevRushReward;
        } else {
          delete nextRushRewards[ticketId];
        }
      }

      state = {
        ...state,
        nightMarketTickets: nextTickets,
        ...(nextHeldTicketId !== state.nightMarketHeldTicketId ? { nightMarketHeldTicketId: nextHeldTicketId } : {}),
        ...(nextRushRewards !== undefined ? { nightMarketRushRewards: nextRushRewards } : {}),
      };
      rolledBackNightMarketTokens.add(rollbackToken);
      return { ok: true, code: FOOD_HANDOFF_CODES.OK, rolledBack: true, snapshot: state };
    },
  };
}

/**
 * Transaction-to-food-play handoff bridge for Changsha milk tea & night market.
 *
 * Delegates all held-food, biting/sipping, interruption, and delivery states
 * strictly to the frozen WP12-06 foodPlay interface without re-implementing
 * the food state machine.
 */
export function createFoodPurchaseHandoff({ foodPlay, wallet, isHandsFull = null, onEvent = null } = {}) {
  if (!hasFoodPlayInterface(foodPlay)) {
    throw new TypeError('createFoodPurchaseHandoff requires a valid foodPlay instance');
  }
  if (!wallet || (typeof wallet.debitFood !== 'function' && typeof wallet.debit !== 'function')) {
    throw new TypeError('createFoodPurchaseHandoff requires a wallet with debitFood() or debit()');
  }

  const inFlight = new Map();
  const completed = new Map();
  const stowedNightMarket = new Map();
  let activeOrder = null;
  let writeQueue = Promise.resolve();

  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.then(() => {}, () => {});
    return run;
  }

  function rollbackFoodPlayHold(previousFoodState) {
    const prevHeld = previousFoodState?.held ?? null;
    const prevHeldState = previousFoodState?.heldState ?? 'none';

    const readHeldSafe = () => {
      try {
        return foodPlay.getState?.()?.held ?? null;
      } catch {
        return null;
      }
    };

    if (readHeldSafe() === prevHeld) {
      return;
    }

    if (typeof foodPlay.restore === 'function') {
      try {
        if (prevHeld != null) {
          foodPlay.restore({ held: prevHeld, heldState: prevHeldState });
        } else {
          foodPlay.restore({ held: null });
        }
      } catch {
        // Swallow secondary onChange errors during rollback; foodPlay updates
        // internal snapshot state before invoking onChange.
      }
    }

    if (prevHeld == null && readHeldSafe() != null) {
      try {
        foodPlay.interrupt('delivery-rollback', { clearStall: false, clearHeld: true });
      } catch {
        // Swallow rollback callback errors
      }
    }
    if (prevHeld == null && readHeldSafe() != null && typeof foodPlay.stow === 'function') {
      try {
        foodPlay.stow();
      } catch {
        // Swallow rollback callback errors
      }
    }
  }

  function emit(type, payload) {
    if (typeof onEvent === 'function') {
      onEvent(Object.freeze({ type, ...payload }));
    }
  }

  function buildNightMarketOrderMeta(operationId, spec, ticket) {
    return Object.freeze({
      operationId,
      kind: 'night-market',
      stallId: spec.stallId,
      stallName: spec.stallName,
      itemId: spec.itemId,
      itemName: spec.itemName,
      portionId: spec.portionId,
      portionName: spec.portionName,
      spiceId: spec.spiceId,
      spiceName: spec.spiceName,
      flavorId: spec.flavorId,
      flavorName: spec.flavorName,
      extras: spec.extras,
      shellCount: spec.shellCount,
      mealLabel: spec.mealLabel,
      priceYuan: spec.priceYuan,
      ticketId: ticket?.id ?? `night-market:${operationId}`,
      spec,
    });
  }

  function syncActiveOrder() {
    const foodState = foodPlay.getState();
    if (!foodState.held) {
      activeOrder = null;
      return null;
    }
    if (!activeOrder) {
      const walletState = wallet.getState?.();
      const heldTicketId = walletState?.nightMarketHeldTicketId;
      const ticket = heldTicketId ? walletState?.nightMarketTickets?.[heldTicketId] : null;
      if (ticket?.status === 'picked_up' && typeof ticket.operationId === 'string') {
        const spec = buildNightMarketFoodSpec(ticket);
        if (spec.ok && spec.id === foodState.held.id) {
          activeOrder = buildNightMarketOrderMeta(ticket.operationId, spec, ticket);
        }
      }
    }
    return activeOrder;
  }

  function checkHandsOccupied() {
    const foodState = foodPlay.getState();
    return Boolean(foodState.held != null || (typeof isHandsFull === 'function' && isHandsFull()));
  }

  async function runDebit({ operationId, kind, order, spec, playerPosition }) {
    if (typeof wallet.debitFood === 'function') {
      return await wallet.debitFood({ operationId, kind, order, spec, playerPosition });
    }
    return await wallet.debit({
      operationId,
      kind,
      amount: spec.priceYuan,
      label: spec.cupLabel ?? spec.mealLabel ?? spec.itemName ?? spec.drinkName ?? kind,
      meta: {
        shopId: spec.shopId ?? spec.stallId ?? null,
        itemId: spec.drinkId ?? spec.itemId ?? null,
      },
      order,
      spec,
      playerPosition,
    });
  }

  async function compensatePayment({ debitResult, operationId, kind, spec, reason }) {
    const amount = debitResult?.amount ?? spec.priceYuan;
    if (typeof wallet.rollbackFood === 'function' && debitResult?.rollbackToken) {
      try {
        const rb = await wallet.rollbackFood(debitResult.rollbackToken, { operationId, kind, amount, reason });
        if (rb && rb.ok) {
          return {
            ok: true,
            rolledBack: true,
            refunded: true,
            refundedYuan: rb.refundedYuan ?? amount,
            balanceAfter: rb.balanceAfter ?? readBalanceSafe(wallet),
          };
        }
      } catch (err) {
        return { ok: false, rolledBack: false, refunded: false, refundedYuan: 0, error: err };
      }
    }
    if (typeof wallet.refund === 'function') {
      try {
        const rf = await wallet.refund({
          operationId,
          refundOperationId: `refund:${operationId}`,
          amount,
          kind,
          label: spec.cupLabel ?? spec.mealLabel ?? kind,
          reason,
        });
        if (rf && rf.ok) {
          return {
            ok: true,
            rolledBack: false,
            refunded: true,
            refundedYuan: rf.refundedYuan ?? amount,
            balanceAfter: rf.balanceAfter ?? readBalanceSafe(wallet),
          };
        }
      } catch (err) {
        return { ok: false, rolledBack: false, refunded: false, refundedYuan: 0, error: err };
      }
    }
    return {
      ok: false,
      rolledBack: false,
      refunded: false,
      refundedYuan: 0,
      balanceAfter: readBalanceSafe(wallet),
    };
  }

  function makeReplayResponse(record) {
    const foodState = foodPlay.getState();
    const balanceNow = readBalanceSafe(wallet);
    return Object.freeze({
      ...record.result,
      replayed: true,
      chargedYuan: 0,
      refundedYuan: 0,
      netDeltaYuan: 0,
      balanceAfter: balanceNow ?? record.result.balanceAfter,
      held: foodState.held,
      heldState: foodState.heldState,
    });
  }

  function failResult(code, extra = {}) {
    const foodState = foodPlay.getState();
    const balanceNow = readBalanceSafe(wallet);
    return Object.freeze({
      ok: false,
      code,
      replayed: false,
      chargedYuan: 0,
      refundedYuan: 0,
      netDeltaYuan: 0,
      balanceAfter: balanceNow,
      held: foodState.held,
      heldState: foodState.heldState,
      ...extra,
    });
  }

  async function executeSingleFlight(operationId, fingerprint, runner) {
    if (!isValidOperationId(operationId)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_OPERATION_ID);
    }
    const existing = completed.get(operationId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        return failResult(FOOD_HANDOFF_CODES.DUPLICATE_OPERATION, { operationId });
      }
      return makeReplayResponse(existing);
    }
    const pendingPromise = inFlight.get(operationId);
    if (pendingPromise) {
      if (pendingPromise.fingerprint !== fingerprint) {
        return failResult(FOOD_HANDOFF_CODES.DUPLICATE_OPERATION, { operationId });
      }
      const first = await pendingPromise.promise;
      if (first.ok) {
        const stored = completed.get(operationId);
        return stored ? makeReplayResponse(stored) : Object.freeze({ ...first, replayed: true, chargedYuan: 0, netDeltaYuan: 0 });
      }
      return first;
    }

    const promise = (async () => {
      try {
        return await enqueueWrite(runner);
      } finally {
        inFlight.delete(operationId);
      }
    })();
    inFlight.set(operationId, { fingerprint, promise });
    return await promise;
  }

  async function purchaseMilkTea({
    operationId,
    order = {},
    playerPos,
    playerPosition,
    cancelled = false,
    signal = null,
    onHandsFull = 'reject',
  } = {}) {
    if (!isValidOperationId(operationId)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_OPERATION_ID);
    }
    if (cancelled === true || signal?.aborted) {
      emit('purchase-cancelled', { kind: 'milk-tea', operationId });
      return failResult(FOOD_HANDOFF_CODES.PURCHASE_CANCELLED, { operationId, kind: 'milk-tea' });
    }
    if (!isPlainObject(order)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, { operationId, kind: 'milk-tea' });
    }

    const pos = resolvePosition(playerPos, playerPosition);
    const quoteOrderInput = {
      ...order,
      pricingContext: {
        ...(isPlainObject(order.pricingContext) ? order.pricingContext : {}),
        ...(pos !== undefined ? { playerPos: pos } : {}),
      },
    };
    const quote = quoteMilkTeaOrder(quoteOrderInput);
    if (!quote.ok) {
      return failResult(quote.code, { operationId, kind: 'milk-tea' });
    }
    const spec = buildMilkTeaFoodSpec(quote);
    if (!spec.ok) {
      return failResult(spec.code, { operationId, kind: 'milk-tea' });
    }

    const fingerprint = canonicalFingerprint({
      kind: 'milk-tea',
      drinkId: spec.drinkId,
      size: spec.size,
      sweetness: spec.sweetness,
      ice: spec.ice,
      toppings: spec.toppings,
    });

    return executeSingleFlight(operationId, fingerprint, async () => {
      if (cancelled === true || signal?.aborted) {
        emit('purchase-cancelled', { kind: 'milk-tea', operationId });
        return failResult(FOOD_HANDOFF_CODES.PURCHASE_CANCELLED, { operationId, kind: 'milk-tea' });
      }

      if (onHandsFull !== 'replace' && checkHandsOccupied()) {
        emit('purchase-blocked', { kind: 'milk-tea', operationId, code: FOOD_HANDOFF_CODES.HANDS_FULL });
        return failResult(FOOD_HANDOFF_CODES.HANDS_FULL, { operationId, kind: 'milk-tea', spec });
      }

      const balanceBefore = readBalanceSafe(wallet);
      const debitResult = await runDebit({
        operationId,
        kind: 'milk-tea',
        order,
        spec,
        playerPosition: () => resolvePosition(playerPos, playerPosition),
      });

      if (!debitResult || !debitResult.ok) {
        return failResult(debitResult?.code || FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, {
          operationId,
          kind: 'milk-tea',
          balanceBefore,
          balanceAfter: debitResult?.balanceAfter ?? readBalanceSafe(wallet),
          spec,
        });
      }

      const chargedYuan = debitResult.replayed ? 0 : (debitResult.amount ?? spec.priceYuan);

      // If underlying wallet replayed an already-committed debit that we did not record,
      // never double-deliver a second cup.
      if (debitResult.replayed) {
        const replayRes = Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: true,
          operationId,
          kind: 'milk-tea',
          chargedYuan: 0,
          refundedYuan: 0,
          netDeltaYuan: 0,
          balanceBefore,
          balanceAfter: debitResult.balanceAfter ?? readBalanceSafe(wallet),
          spec,
          receipt: debitResult.receipt ?? null,
          held: foodPlay.getState().held,
          heldState: foodPlay.getState().heldState,
        });
        completed.set(operationId, { fingerprint, result: replayRes, kind: 'milk-tea', spec, ticketId: null });
        return replayRes;
      }

      // Check cancellation or concurrent hands-full race after async debit before handing off.
      let deliveryFailureReason = null;
      if (signal?.aborted) {
        deliveryFailureReason = FOOD_HANDOFF_CODES.PURCHASE_CANCELLED;
      } else if (onHandsFull !== 'replace' && checkHandsOccupied()) {
        deliveryFailureReason = FOOD_HANDOFF_CODES.HANDS_FULL;
      }

      let heldOk = false;
      let deliveryError = null;
      const prevFoodState = foodPlay.getState();
      if (!deliveryFailureReason) {
        try {
          heldOk = Boolean(foodPlay.hold(spec));
          if (!heldOk) deliveryFailureReason = 'FOOD_HOLD_REJECTED';
        } catch (err) {
          heldOk = false;
          deliveryError = err;
          deliveryFailureReason = 'FOOD_HOLD_THREW';
        }
      }

      if (!heldOk) {
        rollbackFoodPlayHold(prevFoodState);
        const comp = await compensatePayment({
          debitResult,
          operationId,
          kind: 'milk-tea',
          spec,
          reason: deliveryFailureReason,
        });
        const finalCode = deliveryFailureReason === FOOD_HANDOFF_CODES.PURCHASE_CANCELLED && comp.ok
          ? FOOD_HANDOFF_CODES.PURCHASE_CANCELLED
          : comp.ok
            ? FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED
            : FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUND_PENDING;
        emit('delivery-rolled-back', {
          kind: 'milk-tea',
          operationId,
          code: finalCode,
          reason: deliveryFailureReason,
          refundedYuan: comp.refundedYuan,
        });
        return failResult(finalCode, {
          operationId,
          kind: 'milk-tea',
          spec,
          failureReason: deliveryFailureReason,
          rolledBack: Boolean(comp.rolledBack),
          refunded: Boolean(comp.refunded),
          refundPending: !comp.ok,
          chargedYuan,
          refundedYuan: comp.refundedYuan,
          netDeltaYuan: comp.refundedYuan - chargedYuan,
          balanceBefore,
          balanceAfter: comp.balanceAfter ?? readBalanceSafe(wallet),
          ...(deliveryError ? { error: deliveryError } : {}),
        });
      }

      const foodState = foodPlay.getState();
      const orderMeta = Object.freeze({
        operationId,
        kind: 'milk-tea',
        brandId: spec.brandId,
        brandName: spec.brandName,
        drinkId: spec.drinkId,
        drinkName: spec.drinkName,
        cupSize: spec.cupSize,
        sweetness: spec.sweetness,
        ice: spec.ice,
        toppings: spec.toppings,
        cupLabel: spec.cupLabel,
        priceYuan: spec.priceYuan,
        ticketId: null,
        spec,
      });
      activeOrder = orderMeta;

      const successRes = Object.freeze({
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        replayed: false,
        operationId,
        kind: 'milk-tea',
        chargedYuan,
        refundedYuan: 0,
        netDeltaYuan: -chargedYuan,
        balanceBefore,
        balanceAfter: debitResult.balanceAfter ?? readBalanceSafe(wallet),
        spec,
        order: orderMeta,
        receipt: debitResult.receipt ?? null,
        held: foodState.held,
        heldState: foodState.heldState,
      });
      completed.set(operationId, { fingerprint, result: successRes, kind: 'milk-tea', spec, ticketId: null });
      emit('purchase-delivered', { kind: 'milk-tea', operationId, priceYuan: spec.priceYuan, held: foodState.held });
      return successRes;
    });
  }

  async function purchaseNightMarket({
    operationId,
    order = {},
    playerPos,
    playerPosition,
    hour = order?.hour ?? 20,
    weather = order?.weather ?? 'clear',
    rain = order?.rain ?? false,
    immediatePickup = true,
    cancelled = false,
    signal = null,
    onHandsFull = 'reject',
  } = {}) {
    if (!isValidOperationId(operationId)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_OPERATION_ID);
    }
    if (cancelled === true || signal?.aborted) {
      emit('purchase-cancelled', { kind: 'night-market', operationId });
      return failResult(FOOD_HANDOFF_CODES.PURCHASE_CANCELLED, { operationId, kind: 'night-market' });
    }
    if (!isPlainObject(order)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, { operationId, kind: 'night-market' });
    }

    const pos = resolvePosition(playerPos, playerPosition);
    const resolvedOrderStallId = order.stallId !== undefined ? order.stallId : order.anchorId;
    const quote = quoteNightMarketOrder({
      ...order,
      ...(resolvedOrderStallId !== undefined ? { stallId: resolvedOrderStallId } : {}),
      hour,
      weather,
      rain,
      playerPos: pos,
    });
    if (!quote.ok) {
      return failResult(quote.code, { operationId, kind: 'night-market' });
    }
    const spec = buildNightMarketFoodSpec(quote);
    if (!spec.ok) {
      return failResult(spec.code, { operationId, kind: 'night-market' });
    }

    const fingerprint = canonicalFingerprint({
      kind: 'night-market',
      immediatePickup: Boolean(immediatePickup),
      stallId: spec.stallId,
      itemId: spec.itemId,
      portionId: spec.portionId,
      spiceId: spec.spiceId,
      flavorId: spec.flavorId,
      extras: spec.extras,
    });

    return executeSingleFlight(operationId, fingerprint, async () => {
      if (cancelled === true || signal?.aborted) {
        emit('purchase-cancelled', { kind: 'night-market', operationId });
        return failResult(FOOD_HANDOFF_CODES.PURCHASE_CANCELLED, { operationId, kind: 'night-market' });
      }

      if (immediatePickup && onHandsFull !== 'replace' && checkHandsOccupied()) {
        emit('purchase-blocked', { kind: 'night-market', operationId, code: FOOD_HANDOFF_CODES.HANDS_FULL });
        return failResult(FOOD_HANDOFF_CODES.HANDS_FULL, { operationId, kind: 'night-market', spec });
      }

      const balanceBefore = readBalanceSafe(wallet);
      const debitOrder = {
        ...order,
        ...(resolvedOrderStallId !== undefined ? { stallId: resolvedOrderStallId } : {}),
        hour,
        weather,
        rain,
      };
      const debitResult = await runDebit({
        operationId,
        kind: 'night-market',
        order: debitOrder,
        spec,
        playerPosition: () => resolvePosition(playerPos, playerPosition),
      });

      if (!debitResult || !debitResult.ok) {
        return failResult(debitResult?.code || FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, {
          operationId,
          kind: 'night-market',
          balanceBefore,
          balanceAfter: debitResult?.balanceAfter ?? readBalanceSafe(wallet),
          spec,
        });
      }

      const chargedYuan = debitResult.replayed ? 0 : (debitResult.amount ?? spec.priceYuan);
      if (debitResult.replayed) {
        const replayRes = Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: true,
          operationId,
          kind: 'night-market',
          chargedYuan: 0,
          refundedYuan: 0,
          netDeltaYuan: 0,
          balanceBefore,
          balanceAfter: debitResult.balanceAfter ?? readBalanceSafe(wallet),
          spec,
          ticket: debitResult.ticket ?? null,
          receipt: debitResult.receipt ?? null,
          held: foodPlay.getState().held,
          heldState: foodPlay.getState().heldState,
        });
        completed.set(operationId, {
          fingerprint,
          result: replayRes,
          kind: 'night-market',
          spec,
          ticketId: debitResult.ticket?.id ?? `night-market:${operationId}`,
        });
        return replayRes;
      }

      // Cancel check after async debit
      if (signal?.aborted) {
        const comp = await compensatePayment({
          debitResult,
          operationId,
          kind: 'night-market',
          spec,
          reason: FOOD_HANDOFF_CODES.PURCHASE_CANCELLED,
        });
        return failResult(comp.ok ? FOOD_HANDOFF_CODES.PURCHASE_CANCELLED : FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUND_PENDING, {
          operationId,
          kind: 'night-market',
          spec,
          rolledBack: Boolean(comp.rolledBack),
          refunded: Boolean(comp.refunded),
          refundPending: !comp.ok,
          chargedYuan,
          refundedYuan: comp.refundedYuan,
          netDeltaYuan: comp.refundedYuan - chargedYuan,
          balanceBefore,
          balanceAfter: comp.balanceAfter ?? readBalanceSafe(wallet),
        });
      }

      // Two-step ticket mode: paid & ticket stays pending until pickupNightMarket()
      if (!immediatePickup) {
        const ticketRes = Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: false,
          operationId,
          kind: 'night-market',
          pendingPickup: true,
          chargedYuan,
          refundedYuan: 0,
          netDeltaYuan: -chargedYuan,
          balanceBefore,
          balanceAfter: debitResult.balanceAfter ?? readBalanceSafe(wallet),
          spec,
          ticket: debitResult.ticket ?? null,
          receipt: debitResult.receipt ?? null,
          held: foodPlay.getState().held,
          heldState: foodPlay.getState().heldState,
        });
        completed.set(operationId, {
          fingerprint,
          result: ticketRes,
          kind: 'night-market',
          spec,
          ticketId: debitResult.ticket?.id ?? `night-market:${operationId}`,
        });
        emit('night-market-ticket-issued', { operationId, priceYuan: spec.priceYuan, ticket: debitResult.ticket ?? null });
        return ticketRes;
      }

      // Immediate pickup: advance ticket (if wallet tracks tickets) and hand off to foodPlay.hold(spec)
      let ticketAfterPickup = debitResult.ticket ?? null;
      let deliveryFailureReason = null;
      if (onHandsFull !== 'replace' && checkHandsOccupied()) {
        deliveryFailureReason = FOOD_HANDOFF_CODES.HANDS_FULL;
      }

      if (!deliveryFailureReason && typeof wallet.advanceNightMarket === 'function') {
        const adv = await wallet.advanceNightMarket({
          operationId,
          action: 'pickup',
          stallId: spec.stallId,
          anchorId: spec.stallId,
          playerPosition: () => resolvePosition(playerPos, playerPosition),
          handsFull: () => onHandsFull !== 'replace' && checkHandsOccupied(),
        });
        if (!adv || !adv.ok) {
          deliveryFailureReason = adv?.code || 'PICKUP_FAILED';
        } else {
          ticketAfterPickup = adv.ticket ?? ticketAfterPickup;
        }
      }

      let heldOk = false;
      let deliveryError = null;
      const prevFoodState = foodPlay.getState();
      if (!deliveryFailureReason) {
        try {
          heldOk = Boolean(foodPlay.hold(spec));
          if (!heldOk) deliveryFailureReason = 'FOOD_HOLD_REJECTED';
        } catch (err) {
          heldOk = false;
          deliveryError = err;
          deliveryFailureReason = 'FOOD_HOLD_THREW';
        }
      }

      if (!heldOk) {
        rollbackFoodPlayHold(prevFoodState);
        const comp = await compensatePayment({
          debitResult,
          operationId,
          kind: 'night-market',
          spec,
          reason: deliveryFailureReason,
        });
        const finalCode = comp.ok
          ? FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUNDED
          : FOOD_HANDOFF_CODES.DELIVERY_FAILED_REFUND_PENDING;
        emit('delivery-rolled-back', {
          kind: 'night-market',
          operationId,
          code: finalCode,
          reason: deliveryFailureReason,
          refundedYuan: comp.refundedYuan,
        });
        return failResult(finalCode, {
          operationId,
          kind: 'night-market',
          spec,
          failureReason: deliveryFailureReason,
          rolledBack: Boolean(comp.rolledBack),
          refunded: Boolean(comp.refunded),
          refundPending: !comp.ok,
          chargedYuan,
          refundedYuan: comp.refundedYuan,
          netDeltaYuan: comp.refundedYuan - chargedYuan,
          balanceBefore,
          balanceAfter: comp.balanceAfter ?? readBalanceSafe(wallet),
          ...(deliveryError ? { error: deliveryError } : {}),
        });
      }

      const foodState = foodPlay.getState();
      const ticketId = ticketAfterPickup?.id ?? `night-market:${operationId}`;
      const orderMeta = Object.freeze({
        operationId,
        kind: 'night-market',
        stallId: spec.stallId,
        stallName: spec.stallName,
        itemId: spec.itemId,
        itemName: spec.itemName,
        portionId: spec.portionId,
        portionName: spec.portionName,
        spiceId: spec.spiceId,
        spiceName: spec.spiceName,
        flavorId: spec.flavorId,
        flavorName: spec.flavorName,
        extras: spec.extras,
        shellCount: spec.shellCount,
        mealLabel: spec.mealLabel,
        priceYuan: spec.priceYuan,
        ticketId,
        spec,
      });
      activeOrder = orderMeta;

      const successRes = Object.freeze({
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        replayed: false,
        operationId,
        kind: 'night-market',
        pendingPickup: false,
        chargedYuan,
        refundedYuan: 0,
        netDeltaYuan: -chargedYuan,
        balanceBefore,
        balanceAfter: debitResult.balanceAfter ?? readBalanceSafe(wallet),
        spec,
        order: orderMeta,
        ticket: ticketAfterPickup,
        receipt: debitResult.receipt ?? null,
        held: foodState.held,
        heldState: foodState.heldState,
      });
      completed.set(operationId, { fingerprint, result: successRes, kind: 'night-market', spec, ticketId });
      emit('purchase-delivered', { kind: 'night-market', operationId, priceYuan: spec.priceYuan, held: foodState.held });
      return successRes;
    });
  }

  async function pickupNightMarket({
    operationId,
    playerPos,
    playerPosition,
    stallId,
    spotId,
    anchorId,
    cancelled = false,
    signal = null,
    onHandsFull = 'reject',
  } = {}) {
    if (!isValidOperationId(operationId)) {
      return failResult(FOOD_HANDOFF_CODES.INVALID_OPERATION_ID);
    }
    if (cancelled === true || signal?.aborted) {
      return failResult(FOOD_HANDOFF_CODES.PURCHASE_CANCELLED, { operationId, kind: 'night-market' });
    }
    if (typeof wallet.advanceNightMarket !== 'function') {
      return failResult(FOOD_HANDOFF_CODES.NIGHT_MARKET_TICKET_NOT_FOUND, { operationId, kind: 'night-market' });
    }

    return enqueueWrite(async () => {
      const currentState = wallet.getState?.();
      const existingTicket = currentState?.nightMarketTickets?.[`night-market:${operationId}`] ?? null;
      if (!existingTicket) {
        return failResult(FOOD_HANDOFF_CODES.NIGHT_MARKET_TICKET_NOT_FOUND, { operationId, kind: 'night-market' });
      }
      if (existingTicket.status === 'eaten') {
        const foodState = foodPlay.getState();
        return Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: true,
          operationId,
          kind: 'night-market',
          ticket: existingTicket,
          held: foodState.held,
          heldState: foodState.heldState,
        });
      }
      if (existingTicket.status === 'picked_up') {
        const currentOrder = syncActiveOrder();
        const foodState = foodPlay.getState();
        if (foodState.held) {
          if (currentOrder?.operationId === operationId) {
            return Object.freeze({
              ok: true,
              code: FOOD_HANDOFF_CODES.OK,
              replayed: true,
              operationId,
              kind: 'night-market',
              order: currentOrder,
              ticket: existingTicket,
              held: foodState.held,
              heldState: foodState.heldState,
            });
          }
          if (onHandsFull !== 'replace') {
            return failResult(FOOD_HANDOFF_CODES.HANDS_FULL, {
              operationId,
              kind: 'night-market',
              ticket: existingTicket,
            });
          }
        } else if (onHandsFull !== 'replace' && checkHandsOccupied()) {
          return failResult(FOOD_HANDOFF_CODES.HANDS_FULL, {
            operationId,
            kind: 'night-market',
            ticket: existingTicket,
          });
        }
        const saved = stowedNightMarket.get(operationId) ?? null;
        const spec = saved?.orderMeta?.spec ?? buildNightMarketFoodSpec(existingTicket);
        if (!spec || spec.ok === false) {
          return failResult(spec?.code || FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, {
            operationId,
            kind: 'night-market',
            ticket: existingTicket,
          });
        }
        let resumedOk = false;
        const prevFoodState = foodPlay.getState();
        try {
          if (saved && typeof foodPlay.restore === 'function') {
            resumedOk = Boolean(foodPlay.restore({ held: saved.held, heldState: saved.heldState }));
          } else {
            resumedOk = Boolean(foodPlay.hold(spec));
          }
        } catch {
          resumedOk = false;
        }
        if (!resumedOk) {
          rollbackFoodPlayHold(prevFoodState);
          return failResult(FOOD_HANDOFF_CODES.FOOD_SYSTEM_UNAVAILABLE, {
            operationId,
            kind: 'night-market',
            ticket: existingTicket,
          });
        }
        stowedNightMarket.delete(operationId);
        const orderMeta = saved?.orderMeta ?? buildNightMarketOrderMeta(operationId, spec, existingTicket);
        activeOrder = orderMeta;
        const afterFoodState = foodPlay.getState();
        return Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: false,
          resumed: true,
          operationId,
          kind: 'night-market',
          spec,
          order: orderMeta,
          ticket: existingTicket,
          held: afterFoodState.held,
          heldState: afterFoodState.heldState,
        });
      }

      if (onHandsFull !== 'replace' && checkHandsOccupied()) {
        return failResult(FOOD_HANDOFF_CODES.HANDS_FULL, { operationId, kind: 'night-market', ticket: existingTicket });
      }

      const spec = buildNightMarketFoodSpec(existingTicket);
      if (!spec.ok) {
        return failResult(spec.code, { operationId, kind: 'night-market', ticket: existingTicket });
      }

      const resolvedStallId = stallId !== undefined ? stallId : anchorId;
      const adv = await wallet.advanceNightMarket({
        operationId,
        action: 'pickup',
        ...(resolvedStallId !== undefined ? { stallId: resolvedStallId } : {}),
        ...(spotId !== undefined ? { spotId } : {}),
        ...(anchorId !== undefined ? { anchorId } : {}),
        playerPosition: () => resolvePosition(playerPos, playerPosition),
        handsFull: () => onHandsFull !== 'replace' && checkHandsOccupied(),
      });
      if (!adv || !adv.ok) {
        return failResult(adv?.code || FOOD_HANDOFF_CODES.INVALID_FOOD_ORDER, {
          operationId,
          kind: 'night-market',
          ticket: existingTicket,
        });
      }
      if (adv.replayed) {
        const foodState = foodPlay.getState();
        return Object.freeze({
          ok: true,
          code: FOOD_HANDOFF_CODES.OK,
          replayed: true,
          operationId,
          kind: 'night-market',
          ticket: adv.ticket,
          held: foodState.held,
          heldState: foodState.heldState,
        });
      }

      let heldOk = false;
      let deliveryError = null;
      const prevFoodState = foodPlay.getState();
      try {
        heldOk = Boolean(foodPlay.hold(spec));
      } catch (err) {
        heldOk = false;
        deliveryError = err;
      }

      if (!heldOk) {
        rollbackFoodPlayHold(prevFoodState);
        if (typeof wallet.rollbackNightMarket === 'function' && adv.rollbackToken) {
          await wallet.rollbackNightMarket(adv.rollbackToken);
        }
        return failResult(FOOD_HANDOFF_CODES.DELIVERY_FAILED_TICKET_RESTORED, {
          operationId,
          kind: 'night-market',
          spec,
          rolledBack: true,
          ticketStatus: 'pending',
          ...(deliveryError ? { error: deliveryError } : {}),
        });
      }

      const foodState = foodPlay.getState();
      const orderMeta = Object.freeze({
        operationId,
        kind: 'night-market',
        stallId: spec.stallId,
        stallName: spec.stallName,
        itemId: spec.itemId,
        itemName: spec.itemName,
        portionId: spec.portionId,
        portionName: spec.portionName,
        spiceId: spec.spiceId,
        spiceName: spec.spiceName,
        flavorId: spec.flavorId,
        flavorName: spec.flavorName,
        extras: spec.extras,
        shellCount: spec.shellCount,
        mealLabel: spec.mealLabel,
        priceYuan: spec.priceYuan,
        ticketId: adv.ticket?.id ?? `night-market:${operationId}`,
        spec,
      });
      activeOrder = orderMeta;
      return Object.freeze({
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        replayed: false,
        operationId,
        kind: 'night-market',
        spec,
        order: orderMeta,
        ticket: adv.ticket ?? null,
        held: foodState.held,
        heldState: foodState.heldState,
      });
    });
  }

  async function consumeHeld() {
    return enqueueWrite(async () => {
      const orderMeta = syncActiveOrder();
      const beforeState = foodPlay.getState();
      if (!beforeState.held) {
        return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
      }
      const beforeAction = getFoodConsumeAction(beforeState.held);
      const consumeFn = typeof foodPlay.consume === 'function' ? foodPlay.consume : foodPlay.bite;
      const consumed = Boolean(consumeFn());
      if (!consumed) {
        return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
      }
      const afterState = foodPlay.getState();
      const finished = afterState.held === null && afterState.heldState === 'finished';
      const nextAction = afterState.held ? getFoodConsumeAction(afterState.held) : null;
      let ticketResult = null;
      if (finished) {
        if (orderMeta?.kind === 'night-market' && typeof wallet.advanceNightMarket === 'function') {
          ticketResult = await wallet.advanceNightMarket({
            operationId: orderMeta.operationId,
            action: 'eat',
          });
        }
        if (orderMeta?.operationId) stowedNightMarket.delete(orderMeta.operationId);
        activeOrder = null;
      }
      return Object.freeze({
        ok: true,
        code: FOOD_HANDOFF_CODES.OK,
        finished,
        remainingBites: afterState.held?.biteCount ?? 0,
        stepKind: beforeAction.stepKind,
        nextAction,
        held: afterState.held,
        heldState: afterState.heldState,
        order: orderMeta,
        ticketResult,
      });
    });
  }

  function deliverHeld(recipient = null, options = {}) {
    const orderMeta = syncActiveOrder();
    const beforeState = foodPlay.getState();
    if (!beforeState.held) {
      return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
    }
    const delivered = Boolean(foodPlay.deliver(recipient, options));
    if (!delivered) {
      return failResult(FOOD_HANDOFF_CODES.DELIVER_NOT_ALLOWED, { order: orderMeta });
    }
    activeOrder = null;
    const afterState = foodPlay.getState();
    return Object.freeze({
      ok: true,
      code: FOOD_HANDOFF_CODES.OK,
      deliveredOrder: orderMeta,
      held: afterState.held,
      heldState: afterState.heldState,
    });
  }

  function stowHeld() {
    const orderMeta = syncActiveOrder();
    const beforeState = foodPlay.getState();
    if (!beforeState.held) {
      return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
    }
    const stowed = typeof foodPlay.stow === 'function'
      ? Boolean(foodPlay.stow())
      : Boolean(foodPlay.interrupt('stow', { clearStall: false, clearHeld: true }));
    if (!stowed) {
      return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
    }
    if (orderMeta?.kind === 'night-market' && typeof orderMeta.operationId === 'string') {
      stowedNightMarket.set(orderMeta.operationId, {
        orderMeta,
        held: beforeState.held,
        heldState: beforeState.heldState,
      });
    }
    activeOrder = null;
    const afterState = foodPlay.getState();
    return Object.freeze({
      ok: true,
      code: FOOD_HANDOFF_CODES.OK,
      stowedOrder: orderMeta,
      ticketPreserved: orderMeta?.kind === 'night-market',
      held: afterState.held,
      heldState: afterState.heldState,
    });
  }

  function interruptHeld(reason = 'manual', options = {}) {
    const orderMeta = syncActiveOrder();
    const interrupted = Boolean(foodPlay.interrupt(reason, options));
    const afterState = foodPlay.getState();
    if (!afterState.held) {
      activeOrder = null;
    }
    if (!interrupted) {
      return failResult(FOOD_HANDOFF_CODES.NO_HELD_FOOD);
    }
    return Object.freeze({
      ok: true,
      code: FOOD_HANDOFF_CODES.OK,
      interruptedOrder: orderMeta,
      held: afterState.held,
      heldState: afterState.heldState,
    });
  }

  function getState() {
    const food = foodPlay.getState();
    return Object.freeze({
      food,
      activeOrder: syncActiveOrder(),
      balance: readBalanceSafe(wallet),
    });
  }

  return Object.freeze({
    purchaseMilkTea,
    purchaseNightMarket,
    pickupNightMarket,
    consumeHeld,
    biteHeld: consumeHeld,
    stowHeld,
    deliverHeld,
    interruptHeld,
    getState,
  });
}
