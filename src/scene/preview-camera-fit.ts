export class PreviewCameraFitTracker {
  private fittedDocumentId: string | null = null;

  shouldFit(documentId: string): boolean {
    return this.fittedDocumentId !== documentId;
  }

  markFitted(documentId: string): void {
    this.fittedDocumentId = documentId;
  }
}
