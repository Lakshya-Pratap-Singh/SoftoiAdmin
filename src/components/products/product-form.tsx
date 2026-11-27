"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, TextInput, Select, Textarea, SubmitButton, SecondaryButton } from "@/components/ui/form";
import { ImageUpload } from "@/components/products/image-upload";
import { BillOfMaterialsEditor } from "@/components/products/bill-of-materials-editor";
import type { ActionState } from "@/lib/actions/categories";
import { EXTRA_COST_FIELDS, computeFinalCost, toAmount, type ExtraCostKey } from "@/lib/product-cost";

type Category = { id: string; name: string };
type Artisan = { id: string; name: string; code: string };
type ComponentOption = { id: string; name: string; productType: string; costPrice: string | null };

export function ProductForm({
  action,
  categories,
  artisans,
  componentOptions,
  mode,
  defaults,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  categories: Category[];
  artisans: Artisan[];
  componentOptions: ComponentOption[];
  mode: "create" | "edit";
  defaults?: {
    name?: string;
    sku?: string;
    categoryId?: string;
    artisanId?: string;
    productType?: string;
    description?: string;
    imageUrl?: string;
    minimumStock?: number;
    baseCostPrice?: string;
    extraCosts?: Partial<Record<ExtraCostKey, string>>;
    sellingPrice?: string;
    notes?: string;
    bomRows?: { componentProductId: string; quantity: string }[];
  };
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [imageUrl, setImageUrl] = useState(defaults?.imageUrl ?? "");
  const [productType, setProductType] = useState(defaults?.productType ?? "FINISHED_PRODUCT");
  const [costPrice, setCostPrice] = useState(defaults?.baseCostPrice ?? "");
  const [costPriceTouched, setCostPriceTouched] = useState(false);
  const [extras, setExtras] = useState<Record<ExtraCostKey, string>>(() => ({
    materialCost: defaults?.extraCosts?.materialCost ?? "",
    labourCost: defaults?.extraCosts?.labourCost ?? "",
    transportCost: defaults?.extraCosts?.transportCost ?? "",
    packingCost: defaults?.extraCosts?.packingCost ?? "",
    otherCost: defaults?.extraCosts?.otherCost ?? "",
  }));
  const finalCost = computeFinalCost(
    toAmount(costPrice),
    EXTRA_COST_FIELDS.map((f) => toAmount(extras[f.key]))
  );
  const [bomTotal, setBomTotal] = useState<number | null>(null);

  // Bill of Materials tells us the recipe's total cost — keep Cost Price
  // synced to it automatically, but stop overwriting the moment the person
  // types into the field themselves so a manual override always sticks.
  function handleBomTotalChange(total: number) {
    setBomTotal(total);
    if (!costPriceTouched && total > 0) {
      setCostPrice(total.toFixed(2));
    }
  }

  return (
    <form action={formAction} className="flex flex-col gap-8">
      <section className="rounded-lg border border-border bg-surface p-6">
        <h2 className="mb-4 text-[15px] font-medium text-ink">Basic</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Product name" htmlFor="name" required>
            <TextInput id="name" name="name" required defaultValue={defaults?.name} placeholder="e.g. Sunflower Keychain" />
          </Field>
          {mode === "create" && (
            <Field label="Initial quantity" htmlFor="initialQuantity" required>
              <TextInput id="initialQuantity" name="initialQuantity" type="number" min={0} required placeholder="0" />
            </Field>
          )}
          <Field label="SKU" htmlFor="sku" hint="Auto-generated (e.g. SKU-014) if left blank">
            <TextInput id="sku" name="sku" defaultValue={defaults?.sku} placeholder="Leave blank to auto-generate" />
          </Field>
          <Field label="Category" htmlFor="categoryId">
            <Select id="categoryId" name="categoryId" defaultValue={defaults?.categoryId ?? ""}>
              <option value="">No category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Product type" htmlFor="productType">
            <Select
              id="productType"
              name="productType"
              value={productType}
              onChange={(e) => setProductType(e.target.value)}
            >
              <option value="FINISHED_PRODUCT">Finished Product</option>
              <option value="RAW_MATERIAL">Raw Material</option>
              <option value="COMPONENT">Component</option>
            </Select>
          </Field>
          <Field label="Artisan" htmlFor="artisanId" hint="Who makes this specific product">
            <Select id="artisanId" name="artisanId" defaultValue={defaults?.artisanId ?? ""}>
              <option value="">No artisan linked</option>
              {artisans.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.code})
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Product image" htmlFor="imageUrl" hint="Upload a photo, or paste a hosted image link below">
            <ImageUpload value={imageUrl} onChange={setImageUrl} />
            <TextInput
              id="imageUrl"
              name="imageUrl"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://…"
              className="mt-2"
            />
          </Field>
          <Field label="Description" htmlFor="description">
            <Textarea id="description" name="description" rows={3} defaultValue={defaults?.description} />
          </Field>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <h2 className="mb-4 text-[15px] font-medium text-ink">Inventory</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Minimum stock level" htmlFor="minimumStock" hint="Used to trigger low stock alerts">
            <TextInput
              id="minimumStock"
              name="minimumStock"
              type="number"
              min={0}
              defaultValue={defaults?.minimumStock}
              placeholder="0"
            />
          </Field>
        </div>
      </section>

      {productType === "FINISHED_PRODUCT" && (
        <section className="rounded-lg border border-border bg-surface p-6">
          <h2 className="mb-1 text-[15px] font-medium text-ink">Bill of Materials</h2>
          <p className="mb-4 text-sm text-ink-muted">
            What this product is made from — e.g. a bouquet made of stems, wrap, and ribbon.
          </p>
          <BillOfMaterialsEditor
            componentOptions={componentOptions}
            defaultRows={defaults?.bomRows}
            onTotalCostChange={handleBomTotalChange}
          />
        </section>
      )}

      <section className="rounded-lg border border-border bg-surface p-6">
        <h2 className="mb-4 text-[15px] font-medium text-ink">Pricing</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label="Base cost price (₹)"
            htmlFor="baseCostPrice"
            hint={
              productType === "FINISHED_PRODUCT" && bomTotal !== null && bomTotal > 0
                ? costPriceTouched
                  ? `Recipe cost is ₹${bomTotal.toFixed(2)} — click to use it`
                  : "Auto-filled from the recipe above — edit anytime to override"
                : "What the item itself costs, before the extra costs below"
            }
          >
            <TextInput
              id="baseCostPrice"
              name="baseCostPrice"
              type="number"
              step="0.01"
              min={0}
              value={costPrice}
              onChange={(e) => {
                setCostPrice(e.target.value);
                setCostPriceTouched(true);
              }}
            />
            {productType === "FINISHED_PRODUCT" && costPriceTouched && bomTotal !== null && bomTotal > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCostPrice(bomTotal.toFixed(2));
                  setCostPriceTouched(false);
                }}
                className="mt-1 text-xs font-medium text-brand hover:underline"
              >
                Use calculated (₹{bomTotal.toFixed(2)})
              </button>
            )}
          </Field>
          <Field label="Selling price (₹)" htmlFor="sellingPrice">
            <TextInput id="sellingPrice" name="sellingPrice" type="number" step="0.01" min={0} defaultValue={defaults?.sellingPrice} />
          </Field>
        </div>

        <div className="mt-6 border-t border-border pt-4">
          <h3 className="text-sm font-medium text-ink">Additional costs (optional)</h3>
          <p className="mb-3 text-xs text-ink-faint">
            Add whatever applies — each one is added on top of the base cost to give the final cost price.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            {EXTRA_COST_FIELDS.map((f) => (
              <Field key={f.key} label={`${f.label} (₹)`} htmlFor={f.key}>
                <TextInput
                  id={f.key}
                  name={f.key}
                  type="number"
                  step="0.01"
                  min={0}
                  value={extras[f.key]}
                  onChange={(e) => setExtras((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  placeholder="0"
                />
              </Field>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between rounded-md bg-surface-sunken px-4 py-3 text-sm">
            <span className="font-medium text-ink">Final cost price</span>
            <span className="text-[15px] font-medium text-ink">
              {finalCost !== null ? `₹${finalCost.toFixed(2)}` : "—"}
            </span>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <h2 className="mb-4 text-[15px] font-medium text-ink">Other</h2>
        <Field label="Notes" htmlFor="notes">
          <Textarea id="notes" name="notes" rows={2} defaultValue={defaults?.notes} />
        </Field>
      </section>

      {state?.error && (
        <p role="alert" className="rounded-md bg-bad-tint px-3.5 py-2.5 text-sm text-bad">
          {state.error}
        </p>
      )}

      <div className="flex gap-2">
        <SubmitButton>{mode === "create" ? "Add Product" : "Save Changes"}</SubmitButton>
        <Link href="/products">
          <SecondaryButton type="button">Cancel</SecondaryButton>
        </Link>
      </div>
    </form>
  );
}