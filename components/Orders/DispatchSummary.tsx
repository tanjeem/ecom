import React from 'react';

interface DispatchSummaryProps {
  readonly selectedCount: number;
  readonly readyCount: number;
  readonly totalPayable: number;
  readonly onSyncWebsite: () => void;
  readonly onBulkSendPathao: () => void;
  readonly isLoading?: boolean;
  readonly log?: string;
}

export const DispatchSummary: React.FC<DispatchSummaryProps> = ({
  selectedCount,
  readyCount,
  totalPayable,
  onSyncWebsite,
  onBulkSendPathao,
  isLoading = false,
  log = 'Waiting for courier action.',
}) => {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Pathao Dispatch</h2>
          <p>Send checked orders to Pathao and sync courier status, payable amount, and consignment.</p>
        </div>
      </div>
      <div className="dispatch-summary">
        <div>
          <span>Selected</span>
          <strong id="selected-count">{selectedCount}</strong>
        </div>
        <div>
          <span>Ready for Pathao</span>
          <strong id="pathao-ready-count">{readyCount}</strong>
        </div>
        <div>
          <span>Total COD payable</span>
          <strong id="pathao-payable-total">BDT {totalPayable.toLocaleString()}</strong>
        </div>
      </div>
      <div className="toolbar-buttons dispatch-actions">
        <button
          className="secondary-action"
          id="sync-website"
          type="button"
          onClick={onSyncWebsite}
          disabled={isLoading}
        >
          <span>🔄 Sync Website Orders</span>
        </button>
        <button
          className="primary-action"
          id="bulk-send-pathao"
          type="button"
          onClick={onBulkSendPathao}
          disabled={isLoading || selectedCount === 0}
        >
          <span>📤 Send Selected to Pathao</span>
        </button>
      </div>
      <div className="pathao-log" id="pathao-log">
        {log}
      </div>
    </section>
  );
};
