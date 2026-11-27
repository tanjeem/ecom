'use client';

import React, { useState } from 'react';
import { Sidebar } from '@/components/Layout/Sidebar';
import { Topbar } from '@/components/Layout/Topbar';
import { Drawer } from '@/components/Layout/Drawer';
import { DashboardView } from '@/components/Views/DashboardView';
import { OrdersView } from '@/components/Views/OrdersView';
import { InventoryView } from '@/components/Views/InventoryView';
import { ScaleOpsView } from '@/components/Views/ScaleOpsView';
import { FinanceView } from '@/components/Views/FinanceView';
import { DeliveriesView } from '@/components/Views/DeliveriesView';
import { ProductsView } from '@/components/Views/ProductsView';
import { InboxOrdersView } from '@/components/Views/InboxOrdersView';

type ViewType = 'dashboard' | 'orders' | 'inbox' | 'deliveries' | 'products' | 'inventory' | 'finance' | 'scale';

const viewTitles: Record<ViewType, string> = {
  dashboard: 'Dashboard',
  orders: 'Orders',
  inbox: 'Inbox Orders',
  products: 'Products',
  inventory: 'Inventory',
  deliveries: 'Deliveries',
  scale: 'Scale Ops',
  finance: 'Finance Center',
};

const viewComponents: Record<ViewType, React.ComponentType> = {
  dashboard: DashboardView,
  orders: OrdersView,
  inbox: InboxOrdersView,
  deliveries: DeliveriesView,
  products: ProductsView,
  inventory: InventoryView,
  scale: ScaleOpsView,
  finance: FinanceView,
};

export default function Home() {
  const [activeView, setActiveView] = useState<ViewType>('dashboard');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [newOrderSignal, setNewOrderSignal] = useState(0);

  const CurrentView = viewComponents[activeView];

  // Search and "New Order" both live on the Orders view; jump there from anywhere
  const handleSearch = (query: string) => {
    setSearchQuery(query);
    if (query.trim()) setActiveView('orders');
  };
  const handleNewOrder = () => {
    setActiveView('orders');
    setNewOrderSignal((n) => n + 1);
  };

  return (
    <div className="app-shell">
      <Sidebar activeView={activeView} onNavigate={(view) => setActiveView(view as ViewType)} />

      <main className="workspace">
        <Topbar
          title={viewTitles[activeView]}
          searchQuery={searchQuery}
          onSearch={handleSearch}
          onNewOrder={handleNewOrder}
        />

        {activeView === 'orders' ? (
          <OrdersView newOrderSignal={newOrderSignal} searchQuery={searchQuery} />
        ) : activeView === 'dashboard' ? (
          <DashboardView onOpenOrders={() => setActiveView('orders')} />
        ) : (
          <CurrentView />
        )}
      </main>

      <Drawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title="Order Details"
        content={<div>Order details will appear here</div>}
      />
    </div>
  );
}
