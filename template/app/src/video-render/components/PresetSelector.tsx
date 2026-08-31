import { Sparkles } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../client/components/ui/card";
import { ANIMATION_PRESETS } from "../presets";
import type { AnimationPreset } from "../types";

interface PresetSelectorProps {
  selectedPresetId: string | null;
  onSelectPreset: (preset: AnimationPreset) => void;
}

export function PresetSelector({
  selectedPresetId,
  onSelectPreset,
}: PresetSelectorProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles className="text-primary h-4 w-4" />
        <h4 className="text-foreground text-sm font-semibold">
          Quick Start Animation Presets
        </h4>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {ANIMATION_PRESETS.map((preset) => {
          const isSelected = selectedPresetId === preset.id;
          return (
            <Card
              key={preset.id}
              onClick={() => onSelectPreset(preset)}
              className={`hover:border-primary/50 cursor-pointer transition-all hover:shadow-md ${
                isSelected
                  ? "border-primary bg-primary/5 ring-primary ring-1"
                  : "bg-card/50"
              }`}
            >
              <CardHeader className="space-y-1 p-3.5">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-medium">
                    {preset.title}
                  </CardTitle>
                  <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase">
                    {preset.category}
                  </span>
                </div>
                <CardDescription className="line-clamp-2 text-xs">
                  {preset.description}
                </CardDescription>
              </CardHeader>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
