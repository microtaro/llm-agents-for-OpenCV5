import { Dialog as Primitive } from "radix-ui";
import type { ReactElement, ReactNode } from "react";
import { t } from "@/i18n";
import { Button } from "./button";
import { CloseButton } from "./close-button";

export function Dialog({
  open,
  onOpenChange,
  title,
  trigger,
  children,
  footer,
  wide = false,
  full = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;

  trigger?: ReactElement;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;

  full?: boolean;
}) {
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Primitive.Trigger asChild>{trigger}</Primitive.Trigger>}
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-40 bg-[rgba(30,38,50,0.45)]" />
        <Primitive.Content
          aria-describedby={undefined}
          aria-modal="true"

          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const content = event.currentTarget as HTMLElement | null;
            (
              content?.querySelector<HTMLElement>("input, textarea, select") ??
              content?.querySelector<HTMLElement>("[data-dialog-scroll]") ??
              content
            )?.focus();
          }}
          className={`fixed z-40 flex flex-col rounded-md border border-line bg-sheet ${full ? "inset-3" : `left-1/2 top-16 max-h-[calc(100vh-6rem)] w-[calc(100%-2rem)] -translate-x-1/2 ${wide ? "max-w-[860px]" : "max-w-[560px]"}`}`}
        >
          <div className="flex items-center gap-3 border-b border-line px-5 py-3">
            <Primitive.Title className="m-0 text-title font-semibold">{title}</Primitive.Title>
            <span className="flex-1" />
            <Primitive.Close asChild>
              <CloseButton />
            </Primitive.Close>
          </div>
          { }
          <div
            data-dialog-scroll
            tabIndex={-1}
            className={`overflow-y-auto outline-none ${full ? "min-h-0 flex-1" : ""}`}
          >
            {children}
          </div>
          {footer && (
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>
          )}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export function Confirm({
  open,
  title,
  message,
  confirm,
  cancel,
  destructive = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  message?: string;

  children?: ReactNode;
  confirm: string;

  cancel?: string;

  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onCancel()}
      title={title}
      footer={
        <>
          <Button variant={destructive ? "destructive" : "primary"} onClick={onConfirm}>
            {confirm}
          </Button>
          <Button onClick={onCancel}>{cancel ?? t("common.cancel")}</Button>
        </>
      }
    >
      {message && <p className="m-0 px-5 py-4">{message}</p>}
      {children}
    </Dialog>
  );
}
