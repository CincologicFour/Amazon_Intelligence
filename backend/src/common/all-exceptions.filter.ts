import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ProviderUnavailableError } from '../modules/provider/provider.interface';
import { AiResponseInvalidError, AiUnavailableError } from '../modules/ai/mistral.service';

/**
 * Central error handler (§44): logs technical detail server-side, returns
 * only a safe, user-friendly message + stable error code to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please try again.';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = HttpException.name;
      message = exception.message;
      // Exceptions that already carry our { error: { code, message } } shape (e.g. QUOTA_EXCEEDED)
      // keep their own code/message instead of Nest's generic class-name message.
      const body = exception.getResponse() as any;
      if (body?.error?.code && body?.error?.message) {
        code = body.error.code;
        message = body.error.message;
      } else if (typeof body?.message === 'string') {
        message = body.message;
      } else if (Array.isArray(body?.message)) {
        message = body.message.join('; ');
      }
    } else if (exception instanceof ProviderUnavailableError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'PROVIDER_UNAVAILABLE';
      message = 'Product data is temporarily unavailable. Please try again shortly.';
    } else if (exception instanceof AiUnavailableError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'AI_UNAVAILABLE';
      message = 'AI analysis is temporarily unavailable. Please try again shortly.';
    } else if (exception instanceof AiResponseInvalidError) {
      status = HttpStatus.BAD_GATEWAY;
      code = 'AI_RESPONSE_INVALID';
      message = 'AI analysis could not be generated. Please try again.';
    }

    this.logger.error(
      `[${req?.method} ${req?.url}] ${code}: ${(exception as Error)?.message}`,
      (exception as Error)?.stack,
    );

    res.status(status).json({ error: { code, message } });
  }
}
