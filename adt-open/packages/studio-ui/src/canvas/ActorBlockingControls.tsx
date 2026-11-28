import type { StageActor, StagePayload } from "@adt/schema";
import { Trash2, UserPlus, Users } from "lucide-react";
import { Button, RangeControl } from "../components/ui.js";

export interface ActorBlockingControlsProps {
  stage: StagePayload;
  activeSlotIndex: number;
  onChangeSlotIndex: (idx: number) => void;
  onChangeStage: (updater: (prev: StagePayload) => StagePayload) => void;
  defaultActorB?: Partial<Omit<StageActor, "slot" | "transform">>;
}

/**
 * Shared Left-Dock Actor A / Actor B (co-framing) slot switcher and 3D floor transform controls.
 * Preserves existing stage actors when toggling between slots A and B.
 */
export function ActorBlockingControls({
  stage,
  activeSlotIndex,
  onChangeSlotIndex,
  onChangeStage,
  defaultActorB,
}: ActorBlockingControlsProps) {
  const safeSlotIdx = Math.min(activeSlotIndex, Math.max(0, stage.actors.length - 1));
  const activeActor = stage.actors[safeSlotIdx] ?? stage.actors[0];
  const hasActorB = stage.actors.length > 1;

  const handleSelectOrAddB = () => {
    if (hasActorB) {
      onChangeSlotIndex(1);
      return;
    }
    onChangeStage((prev) => {
      if (prev.actors.length > 1) return prev;
      const actorA = prev.actors[0];
      const nudgedA: StageActor =
        Math.abs(actorA.transform.pos[0]) < 0.05
          ? {
              ...actorA,
              transform: {
                ...actorA.transform,
                pos: [-0.35, actorA.transform.pos[1], actorA.transform.pos[2]],
                rot_y_deg: actorA.transform.rot_y_deg === 0 ? 18 : actorA.transform.rot_y_deg,
              },
            }
          : actorA;
      const actorB: StageActor = {
        slot: "B",
        character: defaultActorB?.character ?? actorA.character ?? null,
        body: defaultActorB?.body ?? actorA.body,
        outfit: defaultActorB?.outfit ?? actorA.outfit ?? null,
        pose: defaultActorB?.pose ?? actorA.pose ?? null,
        transform: {
          pos: [0.35, 0, actorA.transform.pos[2]],
          rot_y_deg: -18,
          scale: 1,
        },
      };
      return {
        ...prev,
        secondary_slots: ["B"],
        actors: [nudgedA, actorB],
      };
    });
    onChangeSlotIndex(1);
  };

  const handleRemoveB = () => {
    onChangeSlotIndex(0);
    onChangeStage((prev) => ({
      ...prev,
      subject_slot: prev.actors[0]?.slot ?? "A",
      secondary_slots: [],
      actors: [prev.actors[0]],
      props: prev.props?.filter((p) => !p.attach_to?.startsWith("B.")),
    }));
  };

  const updateActiveActorTransform = (axis: "x" | "z" | "rot", val: number) => {
    onChangeStage((prev) => ({
      ...prev,
      actors: prev.actors.map((a, idx) => {
        if (idx !== safeSlotIdx) return a;
        const [px, py, pz] = a.transform.pos;
        if (axis === "rot") {
          return { ...a, transform: { ...a.transform, rot_y_deg: val } };
        }
        return {
          ...a,
          transform: {
            ...a.transform,
            pos: axis === "x" ? [val, py, pz] : [px, py, val],
          },
        };
      }),
    }));
  };

  return (
    <div
      data-testid="actor-blocking-controls"
      className="grid gap-2 rounded-xl border border-border/75 bg-background/55 p-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground">
          <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          同框机位角色槽
        </span>
        {hasActorB && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-destructive"
            data-testid="btn-remove-actor-b"
            onClick={handleRemoveB}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            移除 B
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1">
        <Button
          size="sm"
          variant={safeSlotIdx === 0 ? "default" : "outline"}
          aria-pressed={safeSlotIdx === 0}
          className="h-7 text-[11px]"
          data-testid="btn-actor-slot-a"
          onClick={() => onChangeSlotIndex(0)}
        >
          角色 A (主)
        </Button>
        <Button
          size="sm"
          variant={safeSlotIdx === 1 ? "default" : "outline"}
          aria-pressed={safeSlotIdx === 1}
          className="h-7 text-[11px]"
          data-testid="btn-actor-slot-b"
          onClick={handleSelectOrAddB}
        >
          {hasActorB ? (
            "角色 B (同框)"
          ) : (
            <>
              <UserPlus className="h-3 w-3" aria-hidden="true" />
              添加角色 B
            </>
          )}
        </Button>
      </div>

      {activeActor && (
        <div className="grid gap-1.5 pt-1 border-t border-border/50">
          <RangeControl
            label={`${activeActor.slot} 横向位置 X`}
            value={Number(activeActor.transform.pos[0].toFixed(2))}
            displayValue={`${activeActor.transform.pos[0].toFixed(2)}m`}
            min={-1.8}
            max={1.8}
            step={0.05}
            onChange={(v) => updateActiveActorTransform("x", v)}
          />
          <RangeControl
            label={`${activeActor.slot} 纵深 Z`}
            value={Number(activeActor.transform.pos[2].toFixed(2))}
            displayValue={`${activeActor.transform.pos[2].toFixed(2)}m`}
            min={-4.0}
            max={-0.8}
            step={0.05}
            onChange={(v) => updateActiveActorTransform("z", v)}
          />
          <RangeControl
            label={`${activeActor.slot} 朝向角度`}
            value={Math.round(activeActor.transform.rot_y_deg ?? 0)}
            displayValue={`${Math.round(activeActor.transform.rot_y_deg ?? 0)}°`}
            min={-180}
            max={180}
            step={2}
            onChange={(v) => updateActiveActorTransform("rot", v)}
          />
        </div>
      )}
    </div>
  );
}
