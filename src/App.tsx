import { useCallback, useState } from "react";
import { AppMenu } from "@/components/app/AppMenu";
import { DocumentExportDialog } from "@/components/app/DocumentExportDialog";
import { DocumentTitle } from "@/components/app/DocumentTitle";
import { GithubMark } from "@/components/app/GithubMark";
import { OpenDocumentDialog } from "@/components/app/OpenDocumentDialog";
import { EngravingPropertiesWidget } from "@/components/sidebar/EngravingPropertiesWidget";
import { EngravingsWidget } from "@/components/sidebar/EngravingsWidget";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/primitives/resizable";
import { EditorViewport } from "@/components/workspace/EditorViewport";
import { PreviewViewport } from "@/components/workspace/PreviewViewport";
import { useDocumentLibrarySync } from "@/store/use-document-library-sync";

export function App() {
  const [openDocuments, setOpenDocuments] = useState(false);
  const [exportDocumentOpen, setExportDocumentOpen] = useState(false);
  const showOpenDocuments = useCallback(() => setOpenDocuments(true), []);
  const showExportDocument = useCallback(() => setExportDocumentOpen(true), []);
  useDocumentLibrarySync();
  return <div className="flex h-screen w-full flex-col overflow-hidden">
    <header className="grid h-10 w-full flex-none grid-cols-[1fr_auto_1fr] items-center bg-sidebar px-2"><AppMenu onExportDocument={showExportDocument} onOpenDocuments={showOpenDocuments} /><DocumentTitle onShowAll={showOpenDocuments} /></header>
    <main className="min-h-0 flex-1"><ResizablePanelGroup orientation="horizontal"><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="80%" id="workspace" minSize="55%"><ResizablePanelGroup orientation="horizontal"><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="50%" id="editor" minSize="30%"><EditorViewport /></ResizablePanel><ResizableHandle withHandle /><ResizablePanel className="h-full min-w-0 overflow-hidden" defaultSize="50%" id="preview" minSize="30%"><PreviewViewport /></ResizablePanel></ResizablePanelGroup></ResizablePanel><ResizableHandle withHandle /><ResizablePanel className="h-full overflow-hidden" defaultSize="20%" id="sidebar" minSize="15%" maxSize="35%"><aside aria-label="Workspace sidebar" className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto overflow-x-hidden bg-sidebar p-2"><EngravingsWidget /><EngravingPropertiesWidget /></aside></ResizablePanel></ResizablePanelGroup></main>
    <footer aria-label="Status bar" className="flex h-6 flex-none items-center justify-between border-t bg-background px-2 text-[11px] text-muted-foreground"><span><span className="text-foreground">Geometry Engravings</span> · v0.1.0</span><a className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground" href="https://github.com/vanrez-nez/geometry-engravings" rel="noreferrer" target="_blank"><GithubMark />vanrez-nez/geometry-engravings</a></footer>
    <OpenDocumentDialog open={openDocuments} onOpenChange={setOpenDocuments} />
    <DocumentExportDialog open={exportDocumentOpen} onOpenChange={setExportDocumentOpen} />
  </div>;
}
