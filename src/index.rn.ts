import { buildEscPos, type PrintSection } from "./escpos.js";
import { runtime } from "./transport/detect.js";

export type { PrintSection };
export type { PrintColumn, PrinterControl } from "./escpos.js";

export interface PrintOptions {
  port?: number;
  baudRate?: number;
  format?: "thermal" | "a4";
  pageSize?: "A4" | "Letter";
  margins?: number;
  title?: string;
}

export async function print(
  type: "network" | "bluetooth" | "usb",
  address: string,
  sections: PrintSection[],
  options?: PrintOptions
): Promise<string> {
  const format = options?.format ?? "thermal";
  const data = format === "a4"
    ? await importPdfBuilder(sections, options)
    : buildEscPos(sections);
  switch (type) {
    case "network": {
      const { sendToPrinter } = await importNetworkTcp();
      return await sendToPrinter(address, options?.port ?? 9100, data);
    }
    case "bluetooth": {
      const { printViaBluetooth, listBluetoothPrinters } = await importBluetooth();
      if (arguments.length === 1 && typeof address === "undefined") {
        return listBluetoothPrinters() as any;
      }
      return await printViaBluetooth(address, data);
    }
    case "usb": {
      const usb = await import("./transport/usb-expo.js");
      if (arguments.length === 1 && typeof address === "undefined") {
        return usb.listUsbPrinters() as any;
      }
      return await usb.printViaUsb(address, data);
    }
  }
}

declare function require(name: string): any;

const _tcpSocketName = String.fromCharCode(114, 101, 97, 99, 116, 45, 110, 97, 116, 105, 118, 101, 45, 116, 99, 112, 45, 115, 111, 99, 107, 101, 116);
const _pdfLibName = String.fromCharCode(112, 100, 102, 45, 108, 105, 98);

async function importNetworkTcp() {
  const rt = runtime();
  if (rt === "expo") {
    const tcp = require(_tcpSocketName);
    return {
      sendToPrinter: async (ip: string, port: number, data: Uint8Array) => {
        return new Promise<string>((resolve, reject) => {
          let settled = false;
          const client = tcp.createConnection(
            { host: ip, port, timeout: 10000 },
            () => {
              (client as any).write(data, undefined, (err?: Error) => {
                if (err) {
                  if (!settled) {
                    settled = true;
                    reject(`Failed to send data: ${err.message}`);
                  }
                  return;
                }
                client.end();
                if (!settled) {
                  settled = true;
                  resolve("Print job sent successfully");
                }
              });
            }
          );
          client.on("error", (err: Error) => {
            client.destroy();
            if (!settled) {
              settled = true;
              reject(`Failed to send data: ${err.message}`);
            }
          });
        });
      },
    };
  }
  throw new Error("TCP printing not available in this runtime");
}

async function importBluetooth() {
  const rt = runtime();
  if (rt === "expo") {
    const expo = await import("./transport/bluetooth-expo.js");
    return {
      printViaBluetooth: expo.printViaBluetooth,
      listBluetoothPrinters: expo.listBluetoothPrinters,
    };
  }
  throw new Error("Bluetooth printing not available in this runtime");
}

export async function listBluetoothPrinters(): Promise<{ name: string; address: string }[]> {
  const { listBluetoothPrinters: fn } = await importBluetooth();
  return fn();
}

export async function listUsbPrinters(): Promise<{ name: string; deviceId: string }[]> {
  const usb = await import("./transport/usb-expo.js");
  const devices = await usb.listUsbPrinters();
  return devices.map((d) => ({
    name: d.name,
    deviceId: `${d.vendorId}:${d.productId}`,
  }));
}

async function importPdfBuilder(
  sections: PrintSection[],
  options?: PrintOptions
): Promise<Uint8Array> {
  let pdfMod: any;
  try {
    pdfMod = require(_pdfLibName);
  } catch {
    throw new Error("A4/PDF printing requires pdf-lib. Install it: npm install pdf-lib");
  }
  const { buildPdf } = await import("./pdf.js");
  return buildPdf(sections, options, pdfMod);
}
