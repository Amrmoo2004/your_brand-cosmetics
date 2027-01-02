
import  { connect } from "mongoose";
import dotenv from "dotenv";
const connectDB = async (): Promise<void> => {
try {
  dotenv.config(); 
  await connect(process.env.MONGO_URI as string, {
    serverSelectionTimeoutMS: 30000,
    maxPoolSize: 20,
    minPoolSize: 5,
    maxIdleTimeMS: 60000,
    socketTimeoutMS: 45000,
    autoIndex: process.env.NODE_ENV !== "production",
  });

console.log("MongoDB connected successfully");

}catch (error) {
    console.error("Error connecting to MongoDB:", error);
    process.exit(1); 
}
}


export default connectDB
