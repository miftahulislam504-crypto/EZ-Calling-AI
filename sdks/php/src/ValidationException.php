<?php

declare(strict_types=1);

namespace EzCalling;

/** HTTP 400 or 422: the request is not valid. See getDetails(). */
class ValidationException extends EzCallingException
{
}
