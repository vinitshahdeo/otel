import {
  BatchSpanProcessor,
  ConsoleSpanExporter,
  SimpleSpanProcessor
} from '@opentelemetry/sdk-trace-base';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { TypeormInstrumentation } from '@opentelemetry/instrumentation-typeorm';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import type { Instrumentation } from '@opentelemetry/instrumentation';

import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION
} from '@opentelemetry/semantic-conventions';

export interface OtelConfig {
  enabled?: boolean;
  serviceName: string;
  serviceVersion?: string;
  environment?: string;
  endpoint: string;
  developerMode?: boolean;
  instrumentations?: Instrumentation[];
}

let sdk: NodeSDK;

export async function initOtel({
  enabled = true,
  serviceName,
  serviceVersion = '1.0.0',
  environment = process.env.NODE_ENV || 'production',
  endpoint,
  developerMode = false,
  instrumentations
}: OtelConfig) {
  if (sdk) {
    console.warn('[OTEL] SDK already initialized');
    return;
  }

  if (!enabled) {
    console.info('[OTEL] disabled');
    return;
  }

  if (!endpoint) {
    throw new Error('[OTEL] missing endpoint configuration');
  }

  try {
    new URL(endpoint);
  } catch {
    throw new Error(`[OTEL] invalid endpoint URL: ${endpoint}`);
  }

  const exporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
  const consoleExporter = new ConsoleSpanExporter();
  const spanProcessor = developerMode
    ? new SimpleSpanProcessor(consoleExporter)
    : new BatchSpanProcessor(exporter);

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: serviceVersion
  });

  const defaults = [
    new HttpInstrumentation(),
    new ExpressInstrumentation(),
    new NestInstrumentation(),
    new TypeormInstrumentation(),
    new PgInstrumentation()
  ];

  sdk = new NodeSDK({
    resource,
    spanProcessor,
    instrumentations: instrumentations ?? defaults
  });

  try {
    await sdk.start();
    console.info(
      `[OTEL] SDK started: ${serviceName}@${serviceVersion} (${environment})`
    );
  } catch (err) {
    console.error('[OTEL] SDK failed to start', err);
    return;
  }

  const shutdown = async (signal: string) => {
    console.info(`[OTEL] shutdown triggered by ${signal}`);
    try {
      await sdk.shutdown();
    } catch (e) {
      console.error('[OTEL] error during shutdown', e);
    } finally {
      process.exit(signal === 'uncaughtException' ? 1 : 0);
    }
  };

  ['SIGTERM', 'SIGINT'].forEach((sig) =>
    process.once(sig, () => shutdown(sig))
  );
  process.once('uncaughtException', (err) => {
    console.error('[OTEL] uncaughtException', err);
    shutdown('uncaughtException');
  });
}
