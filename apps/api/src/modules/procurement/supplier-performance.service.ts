import { Injectable } from "@nestjs/common";
import { money, quantity } from "@medpharma/shared";
import type { RequestActor } from "../../core/context.js";
import { prisma } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import { m, q } from "./common.js";

/**
 * Performance fournisseur (§13, §14) : volume commandé, délai moyen entre la
 * commande et sa première réception, taux de lignes refusées au contrôle
 * qualité, taux de commandes livrées complètes.
 */
@Injectable()
export class SupplierPerformanceService {
  async performance(actor: RequestActor, supplierId: string) {
    const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, companyId: actor.companyId, deletedAt: null }, select: { id: true, name: true, rating: true } });
    if (!supplier) throw new NotFoundError("Fournisseur");
    const orders = await prisma.purchaseOrder.findMany({
      where: { companyId: actor.companyId, supplierId, status: { not: "CANCELLED" } },
      select: { id: true, status: true, totalBase: true, sentAt: true, orderDate: true, expectedAt: true, items: { select: { quantity: true, receivedQuantity: true } }, receipts: { where: { status: { in: ["RECEIVED", "IN_QUALITY_CONTROL", "COMPLETED"] } }, select: { receivedAt: true }, orderBy: { receivedAt: "asc" }, take: 1 } },
    });
    const receiptItems = await prisma.goodsReceiptItem.findMany({ where: { receipt: { companyId: actor.companyId, supplierId, status: "COMPLETED" } }, select: { qcResult: true, quantityReceived: true, quantityRejected: true } });
    const returns = await prisma.purchaseReturn.count({ where: { companyId: actor.companyId, supplierId, status: { in: ["RECEIVED", "CLOSED"] } } });

    const delays: number[] = [];
    let complete = 0;
    let delivered = 0;
    let onTime = 0;
    for (const order of orders) {
      const first = order.receipts[0]?.receivedAt;
      if (first) {
        const start = order.sentAt ?? order.orderDate;
        delays.push(Math.max(0, Math.round((first.getTime() - start.getTime()) / 86_400_000)));
        if (!order.expectedAt || first <= new Date(order.expectedAt.getTime() + 86_400_000)) onTime += 1;
      }
      if (["RECEIVED", "CLOSED"].includes(order.status)) {
        delivered += 1;
        if (order.items.every((i) => quantity.compare(q(i.receivedQuantity), q(i.quantity)) >= 0)) complete += 1;
      }
    }
    const rejectedLines = receiptItems.filter((i) => i.qcResult === "REJECTED" || i.qcResult === "PARTIAL").length;
    const rejectedQuantity = receiptItems.reduce((sum, i) => quantity.add(sum, q(i.quantityRejected)), quantity.zero);
    const receivedQuantity = receiptItems.reduce((sum, i) => quantity.add(sum, q(i.quantityReceived)), quantity.zero);
    const pct = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 1000) / 10);
    return {
      supplier,
      orderCount: orders.length,
      openOrders: orders.filter((o) => ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(o.status)).length,
      totalAmountBase: money.sum(orders.map((o) => m(o.totalBase))),
      averageLeadTimeDays: delays.length ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10 : null,
      onTimeRatePercent: pct(onTime, delays.length),
      qcLines: receiptItems.length,
      rejectedLines,
      rejectedLineRatePercent: pct(rejectedLines, receiptItems.length),
      rejectedQuantity,
      receivedQuantity,
      completeDeliveryRatePercent: pct(complete, delivered),
      deliveredOrders: delivered,
      returns,
    };
  }
}
