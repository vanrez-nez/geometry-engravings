import { useEffect, useState } from "react";

import { Button } from "@/components/ui/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/primitives/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/primitives/select";
import type { DocumentExportFormat } from "@/export/document";
import { downloadActiveDocument } from "@/store/document-actions";

type DocumentExportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function DocumentExportDialog({ open, onOpenChange }: DocumentExportDialogProps) {
  const [format, setFormat] = useState<DocumentExportFormat>("editable");

  useEffect(() => {
    if (open) setFormat("editable");
  }, [open]);

  const optimized = format === "optimized";

  function handleExport(): void {
    downloadActiveDocument(format);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export Document</DialogTitle>
          <DialogDescription>
            Export an editable project or a compact bit-packed runtime document.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-4 rounded-md border bg-muted/20 p-3">
          <label className="flex min-w-0 flex-col gap-0.5 text-sm" htmlFor="document-export-format">
            <span>Export format</span>
            <span className="text-xs text-muted-foreground">
              {optimized
                ? "Resolved cell depths only; cannot be loaded back into the editor."
                : "Complete project including shapes and editor settings."}
            </span>
          </label>
          <Select value={format} onValueChange={(value) => setFormat(value as DocumentExportFormat)}>
            <SelectTrigger id="document-export-format" className="w-44 shrink-0 bg-background" size="xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="editable">Editable document</SelectItem>
              <SelectItem value="optimized">Optimized runtime</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {optimized ? (
          <p className="text-xs text-muted-foreground">
            Layer IDs are generated from engraving names. Repeated names receive a numeric suffix.
          </p>
        ) : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost">Cancel</Button>
          </DialogClose>
          <Button type="button" onClick={handleExport}>Export</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
