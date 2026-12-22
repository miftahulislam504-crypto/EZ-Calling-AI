<?php

declare(strict_types=1);

namespace EzCalling;

/** HTTP 429. See getRetryAfterSeconds(). */
class RateLimitException extends EzCallingException
{
}
