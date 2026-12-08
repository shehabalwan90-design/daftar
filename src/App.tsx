import { useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from './components/layout/AppShell'
import { AuthScreen } from './components/auth/AuthScreen'
import { DashboardView, type CustomerWithBalance } from './components/dashboard/DashboardView'
import { CustomersListView } from './components/customers/CustomersListView'
import { CustomerDetailView } from './components/customers/CustomerDetailView'
import { AddCustomerModal } from './components/customers/AddCustomerModal'
import { TransactionModal } from './components/customers/TransactionModal'
import { ProductsView } from './components/products/ProductsView'
import { SuppliersView } from './components/suppliers/SuppliersView'
import { BlockedCustomersView } from './components/customers/BlockedCustomersView'
import { DailyReportView } from './components/report/DailyReportView'
import { CollectionsView } from './components/collections/CollectionsView'
import { ImportAccountsView } from './components/import/ImportAccountsView'
import { DataAnalysisView } from './components/analytics/DataAnalysisView'
import { AuditLogView } from './components/audit/AuditLogView'
import { SettingsView } from './components/settings/SettingsView'
import { DriveFolderPickerModal, DriveMissingFolderModal } from './components/drive/DriveFolderPickerModal'
import { VoiceLedgerModal } from './components/voice/VoiceLedgerModal'
import { CurrencyProvider } from './components/shared'
import { useDaftarStore } from './hooks/useDaftarStore'
import { customerBalance, getDebtorRating } from './services/ledger/ledgerEngine'
import { shopTypes } from './constants/shopTypes'
import type {
  AppTab,
  CashSale,
  Customer,
  InvoiceStatus,
  Transaction,
  TransactionItem,
  TransactionType,
} from './types/ledger.types'

interface TransactionDraft {
  customerId?: string
  type: TransactionType
  amount?: number
  note?: string
  transaction?: Transaction
  cashSale?: CashSale
}

export default function App() {
  const store = useDaftarStore()
  const [tab, setTab] = useState<AppTab>('home')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const [addingCustomer, setAddingCustomer] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [transactionDraft, setTransactionDraft] = useState<TransactionDraft | null>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)

  const notify = (message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(current => current === message ? '' : current), 3600)
  }

  useEffect(() => () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current) }, [])

  // Reset UI selection when switching accounts/shops
  useEffect(() => {
    setSelectedCustomerId('')
    setTransactionDraft(null)
    setEditingCustomer(null)
    setAddingCustomer(false)
    setTab('home')
  }, [store.account?.id])

  const data = store.data

  const customers = useMemo<CustomerWithBalance[]>(() => {
    if (!data) return []
    return data.customers.map(customer => ({
      ...customer,
      ...customerBalance(customer, data.transactions),
      rating: getDebtorRating(customer, data.transactions),
    }))
  }, [data])

  if (store.startupError) {
    return (
      <div className="startup-error" dir="rtl" role="alert">
        <div className="brand-mark">د</div>
        <h1>تعذّر فتح دفتر البيانات</h1>
        <p>{store.startupError}</p>
        <button className="button button-primary" onClick={() => window.location.reload()}>إعادة المحاولة</button>
      </div>
    )
  }

  if (!store.ready) {
    return (
      <div className="loading-screen" dir="rtl">
        <div className="brand-mark">د</div>
        <strong>دفترك يجهز...</strong>
      </div>
    )
  }

  // Section 1: Strict auth gate — never expose any shop data when signed out or before shop setup
  if (!store.account || store.needsShopSetup || !data) {
    return (
      <AuthScreen
        needsShopSetup={store.needsShopSetup}
        account={store.account}
        isOnline={store.isOnline}
        initialGoogleConfigError={store.authGoogleConfigError}
        onClearGoogleConfigError={store.clearAuthGoogleConfigError}
        onSignInPhone={store.signInWithPhone}
        onSignUpPhone={store.signUpWithPhone}
        onSignInGoogle={store.signInWithGoogle}
        onCompleteShopSetup={store.completeInitialShopSetup}
        onSignOut={store.signOut}
      />
    )
  }

  const activeCurrency = data.shop.currency ?? 'YER'
  const selectedCustomer = data.customers.find(customer => customer.id === selectedCustomerId)
  const shopType = shopTypes.find(item => item.id === data.shop.type)

  const openNewTransaction = (draft: TransactionDraft = { type: 'debt' }) => {
    if (!data.customers.length && draft.type === 'payment') {
      notify('أضف زبوناً أولاً قبل تسجيل حركة')
      setTab('customers')
      return
    }
    setTransactionDraft(draft)
  }

  const saveTransaction = (input: {
    transactionId?: string
    customerId?: string
    customerName?: string
    type: TransactionType
    invoiceId?: string
    items: TransactionItem[]
    amount: number
    discountAmount?: number
    paymentKind?: 'payment' | 'discount'
    note?: string
    createdAt?: string
    invoiceStatus?: InvoiceStatus
    paidAmountOverride?: number
  }) => {
    store.addTransaction(input)
    notify(
      input.transactionId
        ? 'تم حفظ التعديلات وإعادة حساب الأرصدة والمخزون'
        : input.type === 'debt'
          ? 'تم تسجيل الفاتورة بنجاح'
          : 'تم تسجيل السداد بنجاح',
    )
  }

  const selectCustomer = (id: string) => {
    setSelectedCustomerId(id)
    setTab('customers')
  }

  const closeCycle = (customer: CustomerWithBalance) => {
    store.closeCustomerCycle(customer.id, { debt: customer.debt, paid: customer.paid, remaining: customer.remaining })
    notify(`تم إغلاق دورة حساب ${customer.name} وترحيل الرصيد المتبقي`)
  }

  const content = tab === 'home' ? (
    <DashboardView
      customers={customers}
      products={data.products}
      metrics={store.dashboardMetrics}
      onCustomers={() => setTab('customers')}
      onProducts={() => setTab('products')}
      onDailyReport={() => setTab('report')}
      onSelectCustomer={selectCustomer}
      onEditCustomer={customer => setEditingCustomer(customer)}
      onAddCustomer={() => setAddingCustomer(true)}
      onVoice={() => setVoiceOpen(true)}
      onAddTransaction={() => openNewTransaction()}
    />
  ) : tab === 'customers' ? (
    selectedCustomer ? (
      <CustomerDetailView
        customer={selectedCustomer}
        shopName={data.shop.name}
        transactions={data.transactions.filter(item => item.customerId === selectedCustomer.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))}
        archives={data.archives.filter(item => item.customerId === selectedCustomer.id).sort((a, b) => b.closedAt.localeCompare(a.closedAt))}
        balance={customerBalance(selectedCustomer, data.transactions)}
        onBack={() => setSelectedCustomerId('')}
        onEditCustomer={cust => setEditingCustomer(cust)}
        onDeleteCustomer={custId => {
          store.deleteCustomer(custId)
          notify('تم حذف الزبون وتحديث الأرصدة')
        }}
        onNewTransaction={type => openNewTransaction({ customerId: selectedCustomer.id, type })}
        onEditInvoice={transaction => setTransactionDraft({ customerId: selectedCustomer.id, type: 'debt', transaction })}
        onEditPayment={transaction => setTransactionDraft({ customerId: selectedCustomer.id, type: 'payment', transaction })}
        onDeleteTransaction={txId => {
          store.deleteTransaction(txId)
          notify('تم حذف العملية وإعادة حساب الفواتير والرصيد')
        }}
        onPayInvoice={(invoiceId, amount, createdAt, note, discountAmount) => {
          store.addTransaction({
            customerId: selectedCustomer.id,
            invoiceId,
            type: 'payment',
            items: [],
            amount,
            discountAmount,
            createdAt,
            note: note ?? 'سداد الفاتورة',
          })
          notify('تم تسجيل سداد الفاتورة')
        }}
        onPayAll={() => {
          const balance = customerBalance(selectedCustomer, data.transactions)
          if (balance.remaining <= 0) return
          store.addTransaction({
            customerId: selectedCustomer.id,
            type: 'payment',
            items: [],
            amount: balance.remaining,
            note: 'سداد كامل الحساب',
          })
          notify('تم تسجيل سداد كامل الحساب')
        }}
        onCloseCycle={() => {
          const balance = customerBalance(selectedCustomer, data.transactions)
          closeCycle({ ...selectedCustomer, ...balance, rating: getDebtorRating(selectedCustomer, data.transactions) })
        }}
        onToggleBlocked={blocked => {
          store.toggleCustomerBlocked(selectedCustomer.id, blocked)
          notify(blocked ? `تم حظر ${selectedCustomer.name} من الدين` : `تم فك الحظر عن ${selectedCustomer.name}`)
        }}
      />
    ) : (
      <CustomersListView
        customers={customers}
        transactions={data.transactions}
        onSelect={setSelectedCustomerId}
        onEditCustomer={cust => setEditingCustomer(cust)}
        onEditInvoice={tx => setTransactionDraft({ customerId: tx.customerId, type: 'debt', transaction: tx })}
        onAdd={() => setAddingCustomer(true)}
        onVoice={() => setVoiceOpen(true)}
      />
    )
  ) : tab === 'products' ? (
    <ProductsView
      products={data.products}
      categories={shopType?.categories ?? ['عام']}
      suggestions={shopType?.suggestions ?? []}
      onSave={store.saveProduct}
      onDelete={productId => {
        store.deleteProduct(productId)
        notify('تم حذف المنتج من المخزون')
      }}
    />
  ) : tab === 'suppliers' ? (
    <SuppliersView
      suppliers={data.suppliers ?? []}
      supplierTransactions={data.supplierTransactions ?? []}
      onAddDebt={store.addSupplierDebt}
      onPaySupplier={store.paySupplier}
      onUpdateSupplier={store.updateSupplier}
      onDeleteSupplier={store.deleteSupplier}
      onUpdateSupplierTransaction={store.updateSupplierTransaction}
      onDeleteSupplierTransaction={store.deleteSupplierTransaction}
      onToast={notify}
    />
  ) : tab === 'blocked' ? (
    <BlockedCustomersView
      customers={customers}
      onToggleBlock={store.toggleCustomerBlocked}
      onSelectCustomer={selectCustomer}
      onEditCustomer={cust => setEditingCustomer(cust)}
      onToast={notify}
    />
  ) : tab === 'report' ? (
    <DailyReportView
      shopName={data.shop.name}
      transactions={data.transactions}
      cashSales={data.cashSales ?? []}
      products={data.products}
      customers={data.customers}
      onEditCashSale={sale => setTransactionDraft({ type: 'debt', cashSale: sale })}
      onDeleteCashSale={store.deleteCashSale}
      onEditTransaction={tx => setTransactionDraft({ customerId: tx.customerId, type: tx.type, transaction: tx })}
      onToast={notify}
    />
  ) : tab === 'collections' ? (
    <CollectionsView
      customers={customers}
      onCloseCycle={closeCycle}
      onEditCustomer={cust => setEditingCustomer(cust)}
      onToast={notify}
    />
  ) : tab === 'import' ? (
    <ImportAccountsView
      customers={data.customers}
      suppliers={data.suppliers ?? []}
      driveState={store.driveState}
      currentSyncFolderId={data.shop.driveFolderId ?? store.driveState.folderId}
      onConnectDrive={store.connectDrive}
      onAdoptSyncFolder={store.setDriveSyncFolder}
      onExecuteImport={store.applyAccountImport}
      onToast={notify}
    />
  ) : tab === 'analytics' ? (
    <DataAnalysisView
      data={data}
      driveState={store.driveState}
      onConnectDrive={store.connectDrive}
      onAdoptSyncFolder={store.setDriveSyncFolder}
      onToast={notify}
    />
  ) : tab === 'audit' ? (
    <AuditLogView auditLogs={data.auditLogs ?? []} />
  ) : (
    <SettingsView
      account={store.account}
      shop={data.shop}
      shops={store.shops}
      syncState={store.syncState}
      driveState={store.driveState}
      driveSyncing={store.driveSyncing}
      drivePending={store.drivePending}
      driveWarning={store.driveWarning}
      onSelectShop={id => { setSelectedCustomerId(''); void store.selectShop(id) }}
      onCreateShop={store.createAdditionalShop}
      onUpdateShopSettings={store.updateShopSettings}
      onChangeCurrency={store.setCurrency}
      onDownloadBackup={store.downloadBackup}
      onRestoreBackupWithMode={store.restoreBackupWithMode}
      onResetDemoData={store.resetShopToEmpty}
      onConnectDrive={store.connectDrive}
      onDisconnectDrive={store.disconnectDrive}
      onOpenDriveFolderPicker={store.openDriveFolderPicker}
      onUploadDriveNow={store.uploadDriveNow}
      onFetchDriveBackups={store.fetchDriveBackups}
      onFetchDriveBackupText={store.fetchDriveBackupText}
      onSignOut={store.signOut}
      onOpenAuditLog={() => setTab('audit')}
      onToast={notify}
    />
  )

  return (
    <CurrencyProvider currency={activeCurrency}>
      <AppShell
        tab={tab}
        setTab={next => { setTab(next); if (next !== 'customers') setSelectedCustomerId('') }}
        shop={data.shop}
        shops={store.shops}
        onSelectShop={id => { setSelectedCustomerId(''); void store.selectShop(id) }}
        topSyncBadge={store.topSyncBadge}
        onNewTransaction={() => openNewTransaction()}
        onOpenAssistant={() => setVoiceOpen(true)}
      >
        {content}
      </AppShell>

      {addingCustomer && (
        <AddCustomerModal
          onSave={async input => {
            await store.addCustomer(input)
            notify('تمت إضافة الزبون إلى دفترك')
          }}
          onClose={() => setAddingCustomer(false)}
        />
      )}

      {editingCustomer && (
        <AddCustomerModal
          customer={editingCustomer}
          onSave={input => {
            store.updateCustomer(editingCustomer.id, input)
            notify(`تم تحديث بيانات الزبون ${input.name} في جميع الشاشات`)
          }}
          onClose={() => setEditingCustomer(null)}
        />
      )}

      {transactionDraft && (
        <TransactionModal
          customers={data.customers}
          products={data.products}
          transactions={data.transactions}
          initialCustomerId={transactionDraft.customerId}
          initialType={transactionDraft.type}
          initialAmount={transactionDraft.amount}
          initialNote={transactionDraft.note}
          initialTransaction={transactionDraft.transaction}
          initialCashSale={transactionDraft.cashSale}
          onSave={saveTransaction}
          onSaveCashSale={input => {
            store.addCashSale(input)
            notify('تم تسجيل البيع الكاش وتحديث المخزون')
          }}
          onUpdateCashSale={(saleId, input) => {
            store.updateCashSale(saleId, input)
            notify('تم تعديل فاتورة الكاش وتحديث المخزون')
          }}
          onClose={() => setTransactionDraft(null)}
        />
      )}

      {voiceOpen && (
        <VoiceLedgerModal
          customers={data.customers}
          products={data.products}
          transactions={data.transactions}
          suppliers={data.suppliers ?? []}
          supplierTransactions={data.supplierTransactions ?? []}
          cashSales={data.cashSales ?? []}
          shopId={data.shop.id}
          shopName={data.shop.name}
          onSaveTransaction={saveTransaction}
          onAddCustomer={async input => {
            const created = await store.addCustomer(input)
            notify(`تمت إضافة الزبون ${created.name}`)
            return created
          }}
          onDeleteTransaction={txId => {
            store.deleteTransaction(txId)
            notify('تم حذف العملية وتحديث الرصيد')
          }}
          onPaySupplier={input => {
            store.paySupplier(input)
            notify('تم تسجيل سداد المورد')
          }}
          onToggleBlock={(customerId, blocked) => {
            store.toggleCustomerBlocked(customerId, blocked)
            notify(blocked ? 'تم حظر الزبون من الدين' : 'تم فك الحظر عن الزبون')
          }}
          onOpenDailyReport={() => setTab('report')}
          onClose={() => setVoiceOpen(false)}
        />
      )}

      {store.driveFolderSelectionRequired && store.driveState.linked && (
        <DriveFolderPickerModal
          currentFolderId={data.shop.driveFolderId ?? store.driveState.folderId}
          driveState={store.driveState}
          onFetchFolders={store.fetchDriveFolders}
          onSelectFolder={folder => {
            store.setDriveSyncFolder(folder)
            notify(`تم اختيار مجلد المزامنة: ${folder.name}`)
          }}
          onCreateFolder={async folderName => {
            const created = await store.createAndSelectDriveFolder(folderName)
            notify(`تم إنشاء واختيار مجلد المزامنة: ${created.name}`)
            return created
          }}
          onRequestFullDriveAccess={() => store.connectDrive({ fullDriveAccess: true, skipFolderPrompt: true })}
          onClose={store.dismissDriveFolderPicker}
        />
      )}

      {store.driveFolderMissing && (
        <DriveMissingFolderModal
          missingFolder={store.driveFolderMissing}
          onCreateNewFolder={async folderName => {
            const created = await store.createAndSelectDriveFolder(folderName)
            notify(`تم إنشاء مجلد جديد للمزامنة: ${created.name}`)
          }}
          onChooseOtherFolder={() => {
            store.dismissDriveMissingFolder()
            store.openDriveFolderPicker()
          }}
          onClose={store.dismissDriveMissingFolder}
        />
      )}

      {(store.syncState === 'error' || store.driveWarning) && (
        <div className="sync-error" role="status">
          {store.driveWarning || store.errorMessage || 'تعذّرت المزامنة. بياناتك محفوظة على هذا الجهاز.'}
        </div>
      )}
      {toast && <div className="toast-message" role="status">{toast}</div>}
    </CurrencyProvider>
  )
}
