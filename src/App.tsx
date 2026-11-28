import { useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from './components/layout/AppShell'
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
import { SettingsView } from './components/settings/SettingsView'
import { VoiceLedgerModal } from './components/voice/VoiceLedgerModal'
import { CurrencyProvider } from './components/shared'
import { useDaftarStore } from './hooks/useDaftarStore'
import { customerBalance, getDebtorRating } from './services/ledger/ledgerEngine'
import { shopTypes } from './constants/shopTypes'
import type { AppTab, Transaction, TransactionItem, TransactionType } from './types/ledger.types'

interface TransactionDraft {
  customerId?: string
  type: TransactionType
  amount?: number
  note?: string
  transaction?: Transaction
}

export default function App() {
  const store = useDaftarStore()
  const [tab, setTab] = useState<AppTab>('home')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const [addingCustomer, setAddingCustomer] = useState(false)
  const [transactionDraft, setTransactionDraft] = useState<TransactionDraft | null>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)
  const activeCurrency = store.data.shop.currency ?? 'YER'

  const customers = useMemo<CustomerWithBalance[]>(() => store.data.customers.map(customer => ({
    ...customer,
    ...customerBalance(customer, store.data.transactions),
    rating: getDebtorRating(customer, store.data.transactions),
  })), [store.data.customers, store.data.transactions])
  const selectedCustomer = store.data.customers.find(customer => customer.id === selectedCustomerId)
  const shopType = shopTypes.find(item => item.id === store.data.shop.type)

  const notify = (message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(current => current === message ? '' : current), 3600)
  }
  useEffect(() => () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current) }, [])
  const openNewTransaction = (draft: TransactionDraft = { type: 'debt' }) => {
    if (!store.data.customers.length && draft.type === 'payment') {
      notify('أضف زبوناً أولاً قبل تسجيل حركة')
      setTab('customers')
      return
    }
    setTransactionDraft(draft)
  }
  const addTransaction = (input: { transactionId?: string; customerId?: string; customerName?: string; type: TransactionType; items: TransactionItem[]; amount: number; note?: string; createdAt?: string }) => {
    store.addTransaction(input)
    notify(input.transactionId ? 'تم تحديث الفاتورة بنجاح' : input.type === 'debt' ? 'تم تسجيل الفاتورة بنجاح' : 'تم تسجيل السداد بنجاح')
  }
  const selectCustomer = (id: string) => { setSelectedCustomerId(id); setTab('customers') }
  const closeCycle = (customer: CustomerWithBalance) => {
    store.closeCustomerCycle(customer.id, { debt: customer.debt, paid: customer.paid, remaining: customer.remaining })
    notify(`تم إغلاق دورة حساب ${customer.name} وترحيل الرصيد المتبقي`)
  }

  if (store.startupError) return <div className="startup-error" dir="rtl" role="alert"><div className="brand-mark">د</div><h1>تعذّر فتح دفتر البيانات</h1><p>{store.startupError}</p><button className="button button-primary" onClick={() => window.location.reload()}>إعادة المحاولة</button></div>
  if (!store.ready) return <div className="loading-screen" dir="rtl"><div className="brand-mark">د</div><strong>دفترك يجهز...</strong></div>

  const content = tab === 'home' ? <DashboardView customers={customers} products={store.data.products} metrics={store.dashboardMetrics} onCustomers={() => setTab('customers')} onProducts={() => setTab('products')} onDailyReport={() => setTab('report')} onSelectCustomer={selectCustomer} onAddCustomer={() => setAddingCustomer(true)} onVoice={() => setVoiceOpen(true)} onAddTransaction={() => openNewTransaction()} />
    : tab === 'customers' ? selectedCustomer
      ? <CustomerDetailView customer={selectedCustomer} shopName={store.data.shop.name} transactions={store.data.transactions.filter(item => item.customerId === selectedCustomer.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))} archives={store.data.archives.filter(item => item.customerId === selectedCustomer.id).sort((a, b) => b.closedAt.localeCompare(a.closedAt))} balance={customerBalance(selectedCustomer, store.data.transactions)} onBack={() => setSelectedCustomerId('')} onNewTransaction={type => openNewTransaction({ customerId: selectedCustomer.id, type })} onEditInvoice={transaction => setTransactionDraft({ customerId: selectedCustomer.id, type: 'debt', transaction })} onPayInvoice={(invoiceId, amount, createdAt, note) => { store.addTransaction({ customerId: selectedCustomer.id, invoiceId, type: 'payment', items: [], amount, createdAt, note: note ?? 'سداد الفاتورة' }); notify('تم تسجيل سداد الفاتورة') }} onPayAll={() => { const balance = customerBalance(selectedCustomer, store.data.transactions); if (balance.remaining <= 0) return; store.addTransaction({ customerId: selectedCustomer.id, type: 'payment', items: [], amount: balance.remaining, note: 'سداد كامل الحساب' }); notify('تم تسجيل سداد كامل الحساب') }} onCloseCycle={() => { const balance = customerBalance(selectedCustomer, store.data.transactions); closeCycle({ ...selectedCustomer, ...balance, rating: getDebtorRating(selectedCustomer, store.data.transactions) }) }} onToggleBlocked={blocked => { store.toggleCustomerBlocked(selectedCustomer.id, blocked); notify(blocked ? `تم حظر ${selectedCustomer.name} من الدين` : `تم فك الحظر عن ${selectedCustomer.name}`) }} />
      : <CustomersListView customers={customers} transactions={store.data.transactions} onSelect={setSelectedCustomerId} onAdd={() => setAddingCustomer(true)} onVoice={() => setVoiceOpen(true)} />
    : tab === 'products' ? <ProductsView products={store.data.products} categories={shopType?.categories ?? ['عام']} suggestions={shopType?.suggestions ?? []} onSave={store.saveProduct} />
    : tab === 'suppliers' ? <SuppliersView suppliers={store.data.suppliers ?? []} supplierTransactions={store.data.supplierTransactions ?? []} onAddDebt={store.addSupplierDebt} onPaySupplier={store.paySupplier} onToast={notify} />
    : tab === 'blocked' ? <BlockedCustomersView customers={customers} onToggleBlock={store.toggleCustomerBlocked} onSelectCustomer={selectCustomer} onToast={notify} />
    : tab === 'report' ? <DailyReportView shopName={store.data.shop.name} transactions={store.data.transactions} cashSales={store.data.cashSales ?? []} products={store.data.products} customers={store.data.customers} onToast={notify} />
    : tab === 'collections' ? <CollectionsView customers={customers} onCloseCycle={closeCycle} onToast={notify} />
    : <SettingsView shop={store.data.shop} shops={store.shops} syncState={store.syncState} isOwnerAuthenticated={Boolean(store.authUserId && store.authUserId === store.data.shop.ownerId)} verificationPhone={store.ownerVerificationPhone} onSignIn={store.signInOwner} onVerifyOtp={store.verifyOwnerOtp} onSignOut={store.signOutOwner} onSelectShop={id => { setSelectedCustomerId(''); void store.selectShop(id) }} onCreate={store.createShop} onChangeCurrency={store.setCurrency} onDownloadBackup={store.downloadBackup} onRestoreBackup={store.restoreBackup} onResetDemoData={store.resetShopToEmpty} onToast={notify} />

  return <CurrencyProvider currency={activeCurrency}>
    <AppShell tab={tab} setTab={next => { setTab(next); if (next !== 'customers') setSelectedCustomerId('') }} shop={store.data.shop} shops={store.shops} onSelectShop={id => { setSelectedCustomerId(''); void store.selectShop(id) }} syncState={store.syncState} onNewTransaction={() => openNewTransaction()} onOpenAssistant={() => setVoiceOpen(true)}>
      {content}
    </AppShell>
    {addingCustomer && <AddCustomerModal onSave={async input => { await store.addCustomer(input); notify('تمت إضافة الزبون إلى دفترك') }} onClose={() => setAddingCustomer(false)} />}
    {transactionDraft && <TransactionModal customers={store.data.customers} products={store.data.products} initialCustomerId={transactionDraft.customerId} initialType={transactionDraft.type} initialAmount={transactionDraft.amount} initialNote={transactionDraft.note} initialTransaction={transactionDraft.transaction} onSave={addTransaction} onSaveCashSale={input => { store.addCashSale(input); notify('تم تسجيل البيع الكاش وتحديث المخزون') }} onClose={() => setTransactionDraft(null)} />}
    {voiceOpen && (
      <VoiceLedgerModal
        customers={store.data.customers}
        products={store.data.products}
        transactions={store.data.transactions}
        suppliers={store.data.suppliers ?? []}
        supplierTransactions={store.data.supplierTransactions ?? []}
        cashSales={store.data.cashSales ?? []}
        shopId={store.data.shop.id}
        shopName={store.data.shop.name}
        onSaveTransaction={addTransaction}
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
    {store.syncState === 'error' && <div className="sync-error" role="status">{store.errorMessage || 'تعذّرت المزامنة. بياناتك محفوظة على هذا الجهاز.'}</div>}
    {toast && <div className="toast-message" role="status">{toast}</div>}
  </CurrencyProvider>
}
