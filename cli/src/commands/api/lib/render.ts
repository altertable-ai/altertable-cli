import type {
  ApiOperationDetails,
  ApiRouteRow,
} from '@/commands/api/lib/model.ts';
import {
  buildApiOperationDetailsView,
  buildApiRoutesView,
} from '@/commands/api/lib/views.ts';
import { renderDocumentText } from '@/ui/renderers/terminal.ts';

type ApiRoutesRenderOptions = {
  terminalWidth?: number;
};

export function formatApiOperationDetails(
  operation: ApiOperationDetails
): string {
  return renderDocumentText(buildApiOperationDetailsView(operation));
}

export function formatApiRoutes(
  rows: readonly ApiRouteRow[],
  emptyMessage = 'No operations found.',
  options: ApiRoutesRenderOptions = {}
): string {
  return renderDocumentText(
    buildApiRoutesView(rows, {
      emptyMessage,
      terminalWidth: options.terminalWidth,
    })
  );
}
