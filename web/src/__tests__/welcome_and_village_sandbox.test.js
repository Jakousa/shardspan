import { describe, it, expect, vi } from "vitest";
import { DevToolsController } from "../dev_tools.js";
import { ClientWorldBridge } from "../main.js";

describe("DevToolsController Village RPG Offline Sandbox", () => {
  it("seeds patrolling NPCs (including Blacksmith Ilmari) and simulated Traveler peers", () => {
    const world = new ClientWorldBridge();
    const devTools = new DevToolsController({ world });

    const state = devTools.seedVillageSandbox();
    expect(devTools.sandboxEnabled).toBe(true);
    expect(devTools.villageEntities.size).toBe(5);
    expect(world.entities.size).toBe(5);

    const ilmari = world.entities.get(1000);
    expect(ilmari).toBeDefined();
    expect(ilmari.type).toBe(2);
    expect(ilmari.name).toBe("Blacksmith Ilmari");

    const peer = world.entities.get(2001);
    expect(peer).toBeDefined();
    expect(peer.type).toBe(1);
    expect(peer.name).toBe("Traveler #2001");

    expect(state.inventory.currency).toBe(50);
    expect(state.current_weight).toBeGreaterThan(0);

    // Starter items match crates/gameplay/src/village.rs
    expect(state.inventory.slots.find((s) => s && s.item_id === 1001)?.quantity).toBe(3);
    expect(state.inventory.slots.find((s) => s && s.item_id === 1002)?.quantity).toBe(5);
    expect(state.inventory.slots.find((s) => s && s.item_id === 1003)?.quantity).toBe(2);

    // 5 village structure worldObjects seeded without health bars
    expect(world.worldObjects.size).toBe(5);
    for (const id of [90001n, 90002n, 90003n, 90004n, 90005n]) {
      const obj = world.worldObjects.get(id);
      expect(obj).toBeDefined();
      expect(obj.hpPct).toBe(-1.0);
    }
  });

  it("advances patrolling NPC and peer positions and facing yaw on updateVillageSandbox(dt) while Ilmari stays stationary", () => {
    const world = new ClientWorldBridge();
    const devTools = new DevToolsController({ world });
    devTools.seedVillageSandbox();

    const ilmari = world.entities.get(1000);
    const aino = world.entities.get(1001);
    const vaino = world.entities.get(1002);
    const ilmariStart = { x: ilmari.x, z: ilmari.z };
    const ainoStart = { x: aino.x, z: aino.z };
    const vainoStart = { x: vaino.x, z: vaino.z };

    devTools.updateVillageSandbox(1.0);
    // Blacksmith Ilmari stays stationed at his forge (-9, 0, -6)
    expect(ilmari.x).toBeCloseTo(ilmariStart.x, 4);
    expect(ilmari.z).toBeCloseTo(ilmariStart.z, 4);

    // Herbalist Aino and Elder Väinö patrol along their waypoints
    expect(aino.x !== ainoStart.x || aino.z !== ainoStart.z).toBe(true);
    expect(Number.isFinite(aino.yaw)).toBe(true);
    expect(vaino.x !== vainoStart.x || vaino.z !== vainoStart.z).toBe(true);
    expect(Number.isFinite(vaino.yaw)).toBe(true);
  });

  it("supports Blacksmith Ilmari barter, simulated peer inspection, 2-phase P2P trade, reset, and live auth cleanup", () => {
    const world = new ClientWorldBridge();
    const onToast = vi.fn();
    const devTools = new DevToolsController({ world, onToast });
    devTools.seedVillageSandbox();

    const inspectNpc = devTools.inspectVillageTarget(1000);
    expect(inspectNpc.target_merchant.name).toBe("Blacksmith Ilmari");
    expect(inspectNpc.target_merchant.recipes.length).toBeGreaterThanOrEqual(3);

    const inspectPeer = devTools.inspectVillageTarget(2001);
    expect(inspectPeer.peer_message.sender_name).toBe("Traveler #2001");

    // Forge Iron Pickaxe (recipe 1): requires 2x Iron Ore + 1x Firewood, 0 Gold
    const barterOk = devTools.executeVillageBarter(1000, 1);
    expect(barterOk.ok).toBe(true);
    expect(barterOk.inventory.currency).toBe(50);
    const pickaxe = barterOk.inventory.slots.find((s) => s && s.item_id === 2001);
    expect(pickaxe).toBeDefined();
    expect(pickaxe.quantity).toBe(1);

    // Remaining Iron Ore is 1, so forging a second Iron Pickaxe fails cleanly
    const barterFail = devTools.executeVillageBarter(1000, 1);
    expect(barterFail.ok).toBe(false);
    expect(onToast).toHaveBeenCalled();

    // Simulated 2-phase P2P trade with Traveler #2001
    const started = devTools.handleVillageSandboxTradeStart(2001, "Traveler #2001");
    expect(started.ok).toBe(true);
    expect(started.active_trade).toBeDefined();
    expect(started.active_trade.their_locked).toBe(true);
    const sessionId = started.active_trade.session_id;

    const offered = devTools.handleVillageSandboxTradeOffer(sessionId, 10, [
      { item_id: 1002, name: "Wild Herbs", quantity: 2, unit_weight: 0.5 },
    ]);
    expect(offered.ok).toBe(true);
    expect(offered.active_trade.my_locked).toBe(true);
    expect(offered.active_trade.their_locked).toBe(true);

    const accepted = devTools.handleVillageSandboxTradeAccept(sessionId);
    expect(accepted.ok).toBe(true);
    expect(accepted.trade_completed).toBe(true);
    expect(accepted.inventory.currency).toBe(55); // 50 - 10 + 15
    expect(accepted.inventory.slots.find((s) => s && s.item_id === 2003)?.quantity).toBe(1);

    const cancelledStart = devTools.handleVillageSandboxTradeStart(2002);
    const cancelled = devTools.handleVillageSandboxTradeCancel(cancelledStart.active_trade.session_id);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.active_trade).toBeNull();

    // Reset restores starter currency & items
    const resetState = devTools.resetVillageSandbox();
    expect(resetState.inventory.currency).toBe(50);
    expect(resetState.inventory.slots.find((s) => s && s.item_id === 2001)).toBeUndefined();

    // Live auth clears village sandbox entities
    devTools.onLiveAuthSucceeded();
    expect(devTools.sandboxEnabled).toBe(false);
    expect(devTools.villageEntities.size).toBe(0);
    expect(world.entities.size).toBe(0);
  });
});
