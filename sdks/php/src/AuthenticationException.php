<?php

declare(strict_types=1);

namespace EzCalling;

/** HTTP 401: the API key is missing, wrong or revoked. */
class AuthenticationException extends EzCallingException
{
}
