import { useCallback, useState } from "react";
import { AppMenu } from "@/components/app/AppMenu";
import { DocumentTitle } from "@/components/app/DocumentTitle";
import { OpenDocumentDialog } from "@/components/app/OpenDocumentDialog";
import { EngravingPropertiesWidget } from "@/components/sidebar/EngravingPropertiesWidget";
import { EngravingsWidget } from "@/components/sidebar/EngravingsWidget";
import { PreviewSettingsWidget } from "@/components/sidebar/PreviewSettingsWidget";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/primitives/resizable";
import { EditorViewport } from "@/components/workspace/EditorViewport";
import { PreviewViewport } from "@/components/workspace/PreviewViewport";
import { activeEngraving } from "@/model/document";
import { useWorkspaceStore } from "@/store/app";
import { useDocumentLibrarySync } from "@/store/use-document-library-sync";

export function App() {
  const [openDocuments, setOpenDocuments] = useState(false);
  const engraving = useWorkspaceStore((state) => activeEngraving(state.document));
  const showOpenDocuments = useCallback(() => setOpenDocuments(true), []);
  useDocumentLibrarySync();
  return <div className="flex h-screen w-full flex-col overflow-hidden">
    <header className="grid h-10 w-full flex-none grid-cols-[1fr_auto_1fr] items-center bg-sidebar px-2"><AppMenu onOpenDocuments={showOpenDocuments} /><DocumentTitle onShowAll={showOpenDocuments} /></header>
    <main className="min-h-0 flex-1"><ResizablePanelGroup orientation="horizontal"><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="80%" id="workspace" minSize="55%"><ResizablePanelGroup orientation="horizontal"><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="50%" id="editor" minSize="30%"><EditorViewport /></ResizablePanel><ResizableHandle withHandle /><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="50%" id="preview" minSize="30%"><PreviewViewport /></ResizablePanel></ResizablePanelGroup></ResizablePanel><ResizableHandle withHandle /><ResizablePanel className="h-full overflow-hidden" defaultSize="20%" id="sidebar" minSize="15%" maxSize="35%"><aside aria-label="Workspace sidebar" className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto overflow-x-hidden bg-sidebar p-2"><EngravingsWidget /><EngravingPropertiesWidget /><PreviewSettingsWidget /></aside></ResizablePanel></ResizablePanelGroup></main>
    <footer className="flex h-6 flex-none items-center justify-between border-t bg-background px-2 text-[11px] text-muted-foreground"><span><span className="text-foreground">Geometry Engravings</span> · v0.1.0</span><span>{engraving.name} · {engraving.width} × {engraving.height} · {engraving.levels} levels</span></footer>
    <OpenDocumentDialog open={openDocuments} onOpenChange={setOpenDocuments} />
  </div>;
}
