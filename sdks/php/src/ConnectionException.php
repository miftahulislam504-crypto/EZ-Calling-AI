<?php

declare(strict_types=1);

namespace EzCalling;

/** The request never got an answer: a dropped connection or a timeout. */
class ConnectionException extends EzCallingException
{
}
