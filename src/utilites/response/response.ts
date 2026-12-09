
export class ApplicationException extends Error {
    public statusCode: number;
    public details: any;

    constructor(message: string, statusCode = 500, details?: any) {
        super(message);
        this.name = "ApplicationException";
        this.statusCode = statusCode;
        this.details = details;
        Object.setPrototypeOf(this, ApplicationException.prototype);
        Error.captureStackTrace(this, this.constructor);
    }
}

export class BadRequestException extends Error {
    public statusCode: number;
    public details: any;

    constructor(message: string, details?: any) {
        super(message);
        
        this.name = "BadRequestException"; 
        
        this.statusCode = 400; 
        
        this.details = details; 

        Object.setPrototypeOf(this, BadRequestException.prototype);
        
        Error.captureStackTrace(this, this.constructor);
    }
}