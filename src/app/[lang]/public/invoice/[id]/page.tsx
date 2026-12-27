import { getServiceDb } from '@/lib/db/db';
import { bankAccounts, invoices, invoiceLines, tenants } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { PrintButton } from '@/components/print-button';
import StripeCheckoutButton from './StripeCheckoutButton';
import { getInvoiceEffectiveAmount } from '@/lib/utils/invoice-amount';
import { parseUuidParam } from '@/lib/utils/ids';

export const dynamic = 'force-dynamic';

const NON_PUBLIC_STATUSES = new Set(['draft', 'cancelled', 'canceled', 'void', 'storno']);

export default async function PublicInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ success?: string; canceled?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const invoiceId = parseUuidParam(id);

  if (!invoiceId) {
    return notFound();
  }

  const serviceDb = getServiceDb();
  const [invoice] = await serviceDb
    .select()
    .from(invoices)
    .where(eq(invoices.id, invoiceId))
    .limit(1);

  if (!invoice || NON_PUBLIC_STATUSES.has(String(invoice.status || '').toLowerCase())) {
    return notFound();
  }

  const [lines, issuerRows, bankRows] = await Promise.all([
    serviceDb.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId)).catch(() => []),
    invoice.tenantId
      ? serviceDb
          .select({
            name: tenants.name,
            address: tenants.address,
            bulstat: tenants.bulstat,
            vatNumber: tenants.vatNumber,
          })
          .from(tenants)
          .where(eq(tenants.id, invoice.tenantId))
          .limit(1)
          .catch(() => [])
      : Promise.resolve([]),
    invoice.tenantId
      ? serviceDb
          .select({
            iban: bankAccounts.iban,
            bankName: bankAccounts.institutionName,
            currency: bankAccounts.currency,
          })
          .from(bankAccounts)
          .where(eq(bankAccounts.tenantId, invoice.tenantId))
          .limit(1)
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const issuer = issuerRows[0];
  const issuerBank = bankRows[0];
  const effectiveAmount = getInvoiceEffectiveAmount(invoice, lines);

  const isPaid = invoice.status === 'paid' || invoice.status === 'платена';
  const showSuccessMessage = query.success === 'true';

  const billedName = invoice.clientName || invoice.counterpartyName || 'Client';
  const billedAddress = invoice.clientAddress || invoice.counterpartyAddress || '';
  const billedVat = invoice.clientVatNumber || invoice.counterpartyVat || invoice.counterpartyEik || '-';

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        <Card className="shadow-lg border-t-4 border-t-blue-600">
          <CardHeader className="flex flex-col sm:flex-row justify-between items-start sm:items-center space-y-4 sm:space-y-0">
            <div>
              <CardTitle className="text-3xl font-bold flex items-center space-x-2">
                <span className="text-blue-600 text-2xl" aria-hidden="true">#</span>
                <span>Invoice #{invoice.invoiceNumber || invoice.id}</span>
              </CardTitle>
              <CardDescription className="mt-1 text-base">
                Issued on {invoice.issueDate || new Date(invoice.createdAt || Date.now()).toLocaleDateString()}
              </CardDescription>
            </div>

            <Badge variant="secondary" className={`text-lg px-4 py-1 ${isPaid ? 'bg-emerald-100 text-emerald-700' : ''}`}>
              {isPaid ? 'Paid' : invoice.status?.toUpperCase() || 'ISSUED'}
            </Badge>
          </CardHeader>

          <CardContent className="space-y-8">
            {showSuccessMessage && (
              <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-4 flex items-center space-x-3">
                <span className="text-green-600 text-2xl" aria-hidden="true">OK</span>
                <div>
                  <p className="font-semibold">Payment successful!</p>
                  <p className="text-sm">Thank you for your payment. The invoice has been marked as paid.</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 bg-slate-50 p-6 rounded-lg border border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-2">From</h3>
                <p className="font-bold text-slate-900">{issuer?.name || 'Officia ERP'}</p>
                {issuer?.address && (
                  <p className="text-slate-600 whitespace-pre-line mt-1">{issuer.address}</p>
                )}
                <p className="text-slate-600 mt-1">VAT: {issuer?.vatNumber || issuer?.bulstat || '-'}</p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-2">Billed To</h3>
                <p className="font-bold text-slate-900">{billedName}</p>
                {billedAddress && (
                  <p className="text-slate-600 whitespace-pre-line mt-1">{billedAddress}</p>
                )}
                <p className="text-slate-600 mt-1">VAT: {billedVat}</p>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Description</th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Qty</th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Price</th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Total</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-slate-200">
                  {lines.length > 0 ? lines.map((line) => (
                    <tr key={line.id}>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-slate-900">{line.description}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 text-right">{line.quantity}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 text-right">€ {line.unitPrice}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-900 text-right font-medium">
                        € {line.lineTotal || (Number(line.quantity || 0) * Number(line.unitPrice || 0)).toFixed(2)}
                      </td>
                    </tr>
                  )) : (
                    <tr>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-slate-900">Services rendered</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 text-right">1</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 text-right">€ {effectiveAmount.toFixed(2)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-900 text-right font-medium">€ {effectiveAmount.toFixed(2)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="bg-slate-50 px-6 py-4 flex flex-col items-end space-y-2 border-t border-slate-200">
                <div className="flex justify-between w-64 text-sm text-slate-600">
                  <span>Subtotal:</span>
                  <span>€ {invoice.netAmount || invoice.subtotal || effectiveAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between w-64 text-sm text-slate-600">
                  <span>VAT:</span>
                  <span>€ {invoice.vatAmount || '0.00'}</span>
                </div>
                <div className="flex justify-between w-64 text-xl font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Total:</span>
                  <span>€ {effectiveAmount.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {issuerBank?.iban && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-6">
                <h3 className="text-sm font-semibold text-slate-800 uppercase tracking-wider mb-3">Детайли за плащане по банков път</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-slate-500 block">IBAN:</span>
                    <span className="font-mono font-semibold text-slate-900">{issuerBank.iban}</span>
                  </div>
                  {issuerBank.bankName && (
                    <div>
                      <span className="text-slate-500 block">Банка:</span>
                      <span className="font-semibold text-slate-900">{issuerBank.bankName}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-500 block">Титуляр:</span>
                    <span className="font-semibold text-slate-900">{issuer?.name || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Основание:</span>
                    <span className="font-semibold text-slate-900">Фактура № {invoice.invoiceNumber || invoice.id}</span>
                  </div>
                </div>
              </div>
            )}
          </CardContent>

          <CardFooter className="bg-slate-50 flex flex-col sm:flex-row justify-between items-center px-6 py-4 border-t border-slate-200 print:hidden">
            <PrintButton
              label="PDF / Печат"
              className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 w-full sm:w-auto mb-4 sm:mb-0"
            />

            {!isPaid && (
              <StripeCheckoutButton invoiceId={invoiceId} amount={effectiveAmount.toFixed(2)} />
            )}
            {isPaid && (
              <div className="flex items-center text-green-600 font-semibold">
                <span className="mr-2" aria-hidden="true">OK</span> Paid in Full
              </div>
            )}
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
