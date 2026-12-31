"use client";

import { useAssistantSettings } from "@/app/hooks/useAssistantSettings";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/app/components/ui/radio-group";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";

interface SettingsDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

export const SettingsDialog = ({
  isOpen,
  onOpenChange,
}: SettingsDialogProps) => {
  const { provider, setProvider, apiKey, setApiKey } = useAssistantSettings();
  const t = useTranslations("assistant.settings");

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[var(--background)]">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label>{t("provider.label")}</Label>
            <RadioGroup
              value={provider}
              onValueChange={(value) => {
                if (
                  value === "intern" ||
                  value === "openai" ||
                  value === "gemini"
                )
                  setProvider(value);
              }}
            >
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="intern" id="intern" />
                <Label htmlFor="intern">{t("intern.label")}</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="openai" id="openai" />
                <Label htmlFor="openai">OpenAI</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="gemini" id="gemini" />
                <Label htmlFor="gemini">Google Gemini</Label>
              </div>
            </RadioGroup>
          </div>

          {provider === "intern" ? (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>{t("intern.notice")}</p>
              <p className="text-xs">{t("intern.thanks")}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="assistant-api-key">
                {provider === "openai" ? "OpenAI" : "Gemini"} API Key
              </Label>
              <Input
                key={provider}
                id="assistant-api-key"
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby="assistant-key-hint"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
              <p
                id="assistant-key-hint"
                className="text-sm text-muted-foreground"
              >
                {t("apiKey.hint")}
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          {provider !== "intern" && (
            <Button
              type="button"
              variant="outline"
              disabled={!apiKey}
              onClick={() => setApiKey("")}
            >
              {t("apiKey.clear")}
            </Button>
          )}
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
